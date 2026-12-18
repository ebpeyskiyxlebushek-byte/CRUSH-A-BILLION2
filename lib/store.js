import pg from 'pg';
import {emptyDB} from './core.js';
let pool;
function getPool(){const url=process.env.DATABASE_URL||process.env.POSTGRES_URL;if(!url)throw Error('DATABASE_URL missing');return pool??=new pg.Pool({connectionString:url,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000});}
// One locked JSONB row is deliberately a small closed-beta store; no process-global game state.
export async function transact(fn){const c=await getPool().connect();try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout = '2500ms'");await c.query("SET LOCAL statement_timeout = '4000ms'");const q=await c.query('SELECT data FROM crush_state WHERE id=1 FOR UPDATE');if(!q.rowCount)throw Error('Run npm run db:init');const data=q.rows[0].data;const out=await fn(data);await c.query('UPDATE crush_state SET data=$1::jsonb WHERE id=1',[JSON.stringify(data)]);await c.query('COMMIT');return out;}catch(e){try{await c.query('ROLLBACK')}catch{}throw e;}finally{c.release();}}
export async function init(){const p=getPool();await p.query('CREATE TABLE IF NOT EXISTS crush_state (id integer PRIMARY KEY CHECK(id=1), data jsonb NOT NULL)');await p.query('INSERT INTO crush_state(id,data) VALUES(1,$1::jsonb) ON CONFLICT DO NOTHING',[JSON.stringify(emptyDB())]);}
export async function health(){const q=await getPool().query('SELECT id FROM crush_state WHERE id=1');return q.rowCount===1;}
export async function close(){if(pool)await pool.end();}
