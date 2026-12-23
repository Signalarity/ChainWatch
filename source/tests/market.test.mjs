import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {collectMarket,marketSnapshot,normalizeBook} from '../lib/market.mjs';

const ticker={ticker_id:'XBT_USDT',last_price:'258',bid:'257',ask:'258',base_volume:'2000'};
const book={ticker_id:'XBT_USDT',bids:[['257','2'],['250','10']],asks:[['258','3'],['270','20']]};
test('order-book depth excludes distant quotes',()=>{const row=normalizeBook(book,ticker);assert.equal(row.bidDepth1pct,2);assert.equal(row.askDepth1pct,3);assert.throws(()=>normalizeBook({},ticker),/does not match/)});
test('market collection deduplicates trades and retains snapshots',async()=>{const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0008_market.sql',import.meta.url),'utf8'));const get=async path=>path.startsWith('/ticker/')?ticker:path.startsWith('/orderbook')?book:[{trade_id:'a'.repeat(24),type:'buy',trade_timestamp:1797992383846,price:'258',base_volume:'1.5'}];await collectMarket(db,{get,now:1797992400});await collectMarket(db,{get,now:1797992460});const report=marketSnapshot(db,{now:1797992500});assert.equal(report.history.length,2);assert.equal(report.flow24h[0].quantity,1.5);assert.equal(report.latest.ask_depth_1pct,3);db.close()});
