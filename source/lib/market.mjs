export const NONKYC='https://api.nonkyc.io/api/v2',MARKET='XBT_USDT';
const number=value=>{const n=Number(value);if(!Number.isFinite(n)||n<0)throw Error('Invalid public market number');return n};
export async function marketGet(path,{fetcher=fetch}={}){const response=await fetcher(NONKYC+path,{signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error(`NonKYC HTTP ${response.status}`);return response.json()}
export function normalizeBook(book,ticker){
 if(book?.ticker_id!==MARKET||!Array.isArray(book.bids)||!Array.isArray(book.asks)||ticker?.ticker_id!==MARKET)throw Error('NonKYC market response does not match XBT_USDT');
 const bids=book.bids.map(([p,q])=>[number(p),number(q)]),asks=book.asks.map(([p,q])=>[number(p),number(q)]);
 const bid=number(ticker.bid),ask=number(ticker.ask),last=number(ticker.last_price),volume24h=number(ticker.base_volume);
 if(!bid||!ask||ask<bid||!bids.length||!asks.length)throw Error('Invalid or empty NonKYC XBT order book');
 const midpoint=(bid+ask)/2;
 return {last,bid,ask,volume24h,bidDepth1pct:bids.filter(([p])=>p>=midpoint*0.99).reduce((sum,[,q])=>sum+q,0),askDepth1pct:asks.filter(([p])=>p<=midpoint*1.01).reduce((sum,[,q])=>sum+q,0)};
}
export async function collectMarket(sqlite,{get=marketGet,now=Math.floor(Date.now()/1000)}={}){
 const ticker=await get('/ticker/'+MARKET),book=await get('/orderbook?ticker_id='+MARKET+'&depth=100'),trades=await get('/historical_trades?ticker_id='+MARKET+'&limit=100');
 const row=normalizeBook(book,ticker);if(!Array.isArray(trades))throw Error('Invalid NonKYC trade response');
 const insert=sqlite.prepare('INSERT OR IGNORE INTO market_trades(venue,trade_id,time,side,price,quantity) VALUES (?,?,?,?,?,?)');
 sqlite.exec('BEGIN IMMEDIATE');try{
  sqlite.prepare('INSERT OR REPLACE INTO market_samples(time,venue,pair,last,bid,ask,bid_depth_1pct,ask_depth_1pct,volume_24h) VALUES (?,?,?,?,?,?,?,?,?)').run(now,'NonKYC',MARKET,row.last,row.bid,row.ask,row.bidDepth1pct,row.askDepth1pct,row.volume24h);
  for(const t of trades){if(!/^[a-f0-9]{24}$/.test(t.trade_id)||!['buy','sell'].includes(t.type)||!Number.isSafeInteger(t.trade_timestamp))continue;insert.run('NonKYC',t.trade_id,Math.floor(t.trade_timestamp/1000),t.type,number(t.price),number(t.base_volume))}
  sqlite.exec('COMMIT');
 }catch(e){sqlite.exec('ROLLBACK');throw e}
 return {time:now,pair:MARKET,tradesSeen:trades.length,...row};
}
export function marketSnapshot(sqlite,{now=Math.floor(Date.now()/1000)}={}){
 const latest=sqlite.prepare('SELECT * FROM market_samples ORDER BY time DESC LIMIT 1').get()||null;
 const history=sqlite.prepare('SELECT time,last,bid,ask,bid_depth_1pct bidDepth1pct,ask_depth_1pct askDepth1pct,volume_24h volume24h FROM market_samples WHERE time>=? ORDER BY time').all(now-30*86400);
 const flow=sqlite.prepare("SELECT side,COUNT(*) trades,SUM(quantity) quantity FROM market_trades WHERE time>=? GROUP BY side").all(now-86400);
 const recentTrades=sqlite.prepare('SELECT trade_id tradeId,time,side,price,quantity FROM market_trades ORDER BY time DESC LIMIT 15').all();
 let liquiditySignal=null;
 if(latest&&history.length>=30){const values=history.slice(0,-1).map(r=>r.askDepth1pct).sort((a,b)=>a-b),median=values[Math.floor(values.length/2)];if(median>0&&latest.ask_depth_1pct<median/2)liquiditySignal={kind:'thin_asks',detail:'Sell-side depth within 1% of midpoint is below half the observed sample median.',sample:values.length,medianAskDepth1pct:median}}
 return {generatedAt:now,source:'NonKYC public API · XBT_USDT; exchange-reported trades and quotes, not independently audited fills',latest,history:history.slice(-1440),flow24h:flow,recentTrades,liquiditySignal};
}
