import {DatabaseSync} from 'node:sqlite';
import {writeFileSync} from 'node:fs';

const db = new DatabaseSync('/home/hayden/.local/share/chainwatch/collector.sqlite', {readOnly:true});
const addresses = db.prepare("SELECT address FROM addresses WHERE entity='Coinbase' ORDER BY address").all().map(r=>r.address);
addresses.push('352zzNHvsBTaUUNzqB5xbMo8EYdpvHJQB2');
const since = Date.parse('2026-12-12T00:00:00Z') / 1000;
const bases = {btc:'https://mempool.space/api', xbt:'https://mempool.guide/api'};
const report = {since:'2026-12-12T00:00:00Z', checkedAt:new Date().toISOString(), addressCount:addresses.length, results:[], errors:[]};
async function get(url) {
  const r = await fetch(url, {signal:AbortSignal.timeout(20000)});
  if (!r.ok) throw Error(`HTTP ${r.status} ${url}`);
  return r.json();
}
for (const address of addresses) {
  const row = {address, chains:{}};
  for (const [chain,base] of Object.entries(bases)) {
    try {
      const recent = [];
      let last = '', complete = false;
      for (let page=0; page<20; page++) {
        const path = `/address/${address}/txs/chain${last?'/'+last:''}`;
        const txs = await get(base+path);
        for (const tx of txs) if (tx.status?.confirmed && tx.status.block_time>=since) recent.push({txid:tx.txid,time:tx.status.block_time});
        if (txs.length<25 || txs.some(tx=>tx.status?.confirmed && tx.status.block_time<since)) {complete=true;break;}
        last=txs.at(-1).txid;
        await new Promise(resolve=>setTimeout(resolve,500));
      }
      row.chains[chain]={recent,complete};
    } catch(e) {row.chains[chain]={error:String(e)};report.errors.push({address,chain,error:String(e)});}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  const btc=new Set(row.chains.btc?.recent?.map(t=>t.txid)||[]), xbt=new Set(row.chains.xbt?.recent?.map(t=>t.txid)||[]);
  row.btcOnly=[...btc].filter(t=>!xbt.has(t));row.xbtOnly=[...xbt].filter(t=>!btc.has(t));row.shared=[...btc].filter(t=>xbt.has(t));
  report.results.push(row);
  if (report.results.length%10===0) console.log(`${report.results.length}/${addresses.length} addresses checked`);
}
writeFileSync('/tmp/coinbase-recent-check.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({addresses:report.addressCount,errors:report.errors.length,incomplete:report.results.filter(r=>Object.values(r.chains).some(c=>!c.complete)).length,active:report.results.filter(r=>Object.values(r.chains).some(c=>c.recent?.length)).length,btcOnly:report.results.reduce((n,r)=>n+r.btcOnly.length,0),xbtOnly:report.results.reduce((n,r)=>n+r.xbtOnly.length,0),shared:report.results.reduce((n,r)=>n+r.shared.length,0),report:'/tmp/coinbase-recent-check.json'}));
