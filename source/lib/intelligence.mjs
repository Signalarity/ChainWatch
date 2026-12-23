export const XBT_API='https://mempool.guide/api';
// Mainnet consensus in src/kernel/chainparams.cpp and src/consensus/dynamic_cbm.h.
// The rolling rule begins at 979919; RDTS expiry is 2027-09-01 UTC.
export const LONG_MATURITY_START=979919,LONG_MATURITY_BLOCKS=180*144,RDTS_EXPIRY=1819756800;
export function maturityAt(height,parentMedianTime){if(height<LONG_MATURITY_START)return null;if(parentMedianTime>=RDTS_EXPIRY)return null;return {requiredBlocks:LONG_MATURITY_BLOCKS,spendHeight:height+LONG_MATURITY_BLOCKS}}
export function attributionScore(attribution){if(!attribution?.source_url)return null;return attribution.confidence==='Public registry'?60:attribution.confidence==='Cluster attribution'?30:null}
export async function explorer(path,{base=XBT_API,fetcher=fetch}={}){
 const response=await fetcher(base+path,{signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error(`XBT explorer HTTP ${response.status} for ${path}`);
 return path.startsWith('/block-height/')||path==='/blocks/tip/height'?response.text():response.json();
}
export function transactionFlows(tx,height,time){
 const flows=new Map();
 function add(out,key){if(!out?.scriptpubkey_address||!Number.isSafeInteger(out.value)||out.value<0)return;const address=out.scriptpubkey_address,row=flows.get(address)||{txid:tx.txid,address,received:0,spent:0,height,time};row[key]+=out.value;flows.set(address,row)}
 for(const input of tx.vin||[])add(input.prevout,'spent');
 for(const output of tx.vout||[])add(output,'received');
 return [...flows.values()];
}
export async function indexBlock(sqlite,height,{get=explorer}={}){
 const hash=await get('/block-height/'+height);
 if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Invalid XBT block hash');
 const block=await get('/block/'+hash);
 if(block.height!==height||block.id!==hash||!Number.isInteger(block.tx_count))throw Error('Inconsistent XBT block metadata');
 const txs=[];
 for(let offset=0;offset<block.tx_count;offset+=25){const page=await get(`/block/${hash}/txs/${offset}`);if(!Array.isArray(page)||page.length!==Math.min(25,block.tx_count-offset))throw Error('Incomplete XBT transaction page');txs.push(...page)}
 const insertTx=sqlite.prepare('INSERT OR REPLACE INTO intel_txs(txid,height,time,input_count,output_count,fee,coinbase) VALUES (?,?,?,?,?,?,?)');
 const insertFlow=sqlite.prepare('INSERT OR REPLACE INTO intel_flows(txid,address,received,spent,height,time) VALUES (?,?,?,?,?,?)');
 sqlite.exec('BEGIN IMMEDIATE');try{
  const prior=sqlite.prepare('SELECT hash FROM intel_blocks WHERE height=?').get(height);
  if(prior&&prior.hash!==hash){sqlite.prepare('DELETE FROM intel_flows WHERE height=?').run(height);sqlite.prepare('DELETE FROM intel_txs WHERE height=?').run(height)}
  for(const tx of txs){const coinbase=!!tx.vin?.some(v=>v.is_coinbase);insertTx.run(tx.txid,height,block.timestamp,tx.vin?.length||0,tx.vout?.length||0,Number.isSafeInteger(tx.fee)?tx.fee:null,coinbase?1:0);for(const row of transactionFlows(tx,height,block.timestamp))insertFlow.run(row.txid,row.address,row.received,row.spent,height,row.time)}
  sqlite.prepare('INSERT OR REPLACE INTO intel_blocks(height,hash,time,tx_count,difficulty) VALUES (?,?,?,?,?)').run(height,hash,block.timestamp,block.tx_count,block.difficulty??null);
  sqlite.exec('COMMIT');
 }catch(e){sqlite.exec('ROLLBACK');throw e}
 return {height,hash,txs:txs.length,time:block.timestamp};
}
export async function scanRecent(sqlite,{blocks=10,get=explorer}={}){
 if(!Number.isInteger(blocks)||blocks<1||blocks>1000)throw Error('blocks must be 1–1000');
 const tip=Number(await get('/blocks/tip/height'));
 if(!Number.isInteger(tip)||tip<961640)throw Error('Invalid XBT tip');
 const min=sqlite.prepare('SELECT MIN(height) h,MAX(height) max_h FROM intel_blocks').get();
 const results=[];
 if(min.max_h!==null){results.push(await indexBlock(sqlite,min.max_h,{get}));for(let height=min.max_h+1;height<=tip&&results.length<blocks;height++)results.push(await indexBlock(sqlite,height,{get}))}
 let next=min.h===null?tip:min.h-1;
 while(next>=961640&&results.length<blocks){results.push(await indexBlock(sqlite,next,{get}));next--}
 return {tip,indexed:results.length,first:results.at(0)?.height,last:results.at(-1)?.height,coverage:coverage(sqlite)};
}
export function coverage(sqlite){const r=sqlite.prepare('SELECT COUNT(*) blocks,MIN(height) firstHeight,MAX(height) lastHeight,MIN(time) firstTime,MAX(time) lastTime,SUM(tx_count) transactions FROM intel_blocks').get();return r}
export function anomalySnapshot(sqlite,{now=Math.floor(Date.now()/1000)}={}){
 const rows=sqlite.prepare('SELECT t.txid,t.height,t.time,t.input_count inputCount,t.output_count outputCount,SUM(f.received) outputSats FROM intel_txs t JOIN intel_flows f ON f.txid=t.txid WHERE t.coinbase=0 AND t.time>=? GROUP BY t.txid ORDER BY outputSats').all(now-7*86400);
 if(rows.length<1000)return {baseline:'Insufficient covered transactions for a rolling baseline',sample:rows.length,largeTransfers:[]};
 const cutoff=rows[Math.floor((rows.length-1)*0.995)].outputSats;
 return {baseline:'Top 0.5% of observed transaction output values in the covered 7-day window',sample:rows.length,p995Sats:cutoff,largeTransfers:rows.filter(r=>r.outputSats>=cutoff).sort((a,b)=>b.outputSats-a.outputSats).slice(0,15)};
}
export function intelligenceSnapshot(sqlite,{now=Math.floor(Date.now()/1000)}={}){
 const c=coverage(sqlite),since=now-30*86400;
 const windows={};
 for(const days of [1,7,30,90]){
  const start=now-days*86400;
  const large=sqlite.prepare(`SELECT f.address,SUM(f.received-f.spent) netSats,SUM(f.received) receivedSats,SUM(f.spent) spentSats,COUNT(*) txCount,MAX(f.time) lastTime FROM intel_flows f JOIN intel_txs t ON t.txid=f.txid WHERE f.time>=? AND t.coinbase=0 GROUP BY f.address HAVING netSats>0 ORDER BY netSats DESC LIMIT 30`).all(start);
  windows[days]=large.map(r=>{const attribution=sqlite.prepare('SELECT entity,confidence,source_url FROM addresses WHERE address=?').get(r.address)||null;return {...r,evidence:sqlite.prepare('SELECT f.txid,f.received,f.spent,f.time,t.input_count inputCount,t.output_count outputCount FROM intel_flows f JOIN intel_txs t ON t.txid=f.txid WHERE f.address=? AND f.time>=? ORDER BY f.received-f.spent DESC LIMIT 5').all(r.address,start),consolidationLike:sqlite.prepare('SELECT COUNT(*) n FROM intel_flows f JOIN intel_txs t ON t.txid=f.txid WHERE f.address=? AND f.time>=? AND f.received>f.spent AND t.input_count>=5 AND t.output_count=1').get(r.address,start).n,attribution,attributionScore:attributionScore(attribution)}});
 }
 const exchange=sqlite.prepare(`SELECT a.entity,SUM(f.received) inflowSats,SUM(f.spent) outflowSats,COUNT(DISTINCT f.txid) txCount FROM intel_flows f JOIN addresses a ON a.address=f.address JOIN intel_txs t ON t.txid=f.txid WHERE f.time>=? AND t.coinbase=0 AND (lower(a.entity) LIKE '%exchange%' OR a.entity IN ('Coinbase','Binance','NonKYC','SafeTrade','Neoxa')) GROUP BY a.entity ORDER BY inflowSats+outflowSats DESC LIMIT 20`).all(since);
 const recent=sqlite.prepare('SELECT txid,height,time,input_count,output_count FROM intel_txs WHERE coinbase=0 AND time>=? ORDER BY height DESC LIMIT 500').all(since);
 const rewards=sqlite.prepare('SELECT COUNT(DISTINCT t.height) blocks,COALESCE(SUM(f.received),0) sats FROM intel_flows f JOIN intel_txs t ON t.txid=f.txid WHERE t.coinbase=1 AND f.time>=?').get(now-86400);
 const miningPayouts=sqlite.prepare('SELECT f.address,COUNT(DISTINCT t.height) blocks,SUM(f.received) sats FROM intel_flows f JOIN intel_txs t ON t.txid=f.txid WHERE t.coinbase=1 AND t.time>=? GROUP BY f.address ORDER BY blocks DESC LIMIT 10').all(now-7*86400);
 const maturity={rule:'Mainnet rolling long maturity until RDTS expiry; later DCBM requires chain-specific retarget data',startHeight:LONG_MATURITY_START,requiredBlocks:LONG_MATURITY_BLOCKS,firstUnlockHeight:LONG_MATURITY_START+LONG_MATURITY_BLOCKS,coveredRewards:sqlite.prepare('SELECT COUNT(*) n,COALESCE(SUM(tx_count),0) tx_count FROM intel_blocks WHERE height>=?').get(LONG_MATURITY_START),nextIndexedUnlockHeight:c.firstHeight>=LONG_MATURITY_START?c.firstHeight+LONG_MATURITY_BLOCKS:null,remainingBlocks:c.firstHeight>=LONG_MATURITY_START?Math.max(0,c.firstHeight+LONG_MATURITY_BLOCKS-c.lastHeight):null};
 return {generatedAt:now,scope:'Indexed XBT blocks only; address totals are observed net flow, not verified holdings or common-owner clusters.',coverage:c,windows,exchange,recent,rewards24h:rewards,miningPayouts,maturity,anomalies:anomalySnapshot(sqlite,{now})};
}
