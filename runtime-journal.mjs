// Sealed data is separate from the 0.6 ledger. Opaque identifiers, state and
// timestamps remain observable without the operator's key. No grant or lease
// belongs in the encrypted payload either.
import {createCipheriv,createDecipheriv,createHmac,randomBytes,hkdfSync} from 'node:crypto'

export function ensureJournal(db){
 db.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS checkpoints(
   id TEXT PRIMARY KEY, phase TEXT NOT NULL, seq INTEGER NOT NULL, saved INTEGER NOT NULL, box BLOB NOT NULL
 );
 CREATE TABLE IF NOT EXISTS journal_events(
   id TEXT NOT NULL, at INTEGER NOT NULL, event TEXT NOT NULL, seq INTEGER
 );
 CREATE TABLE IF NOT EXISTS watch(
   binding TEXT NOT NULL, state TEXT NOT NULL, supervisor INTEGER, restarts INTEGER NOT NULL,
   retries INTEGER NOT NULL, retryAt INTEGER, startAt INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS watch_tasks(id TEXT PRIMARY KEY, tries INTEGER NOT NULL, due INTEGER);
 CREATE TRIGGER IF NOT EXISTS trim_events AFTER INSERT ON journal_events BEGIN
   DELETE FROM journal_events WHERE rowid<=new.rowid-2000;
 END;
 CREATE TRIGGER IF NOT EXISTS log_checkpoint AFTER INSERT ON checkpoints BEGIN
   INSERT INTO journal_events VALUES(new.id,new.saved,new.phase,new.seq);
 END;
 CREATE TRIGGER IF NOT EXISTS log_dispatch AFTER INSERT ON ledger BEGIN
   INSERT INTO journal_events VALUES(new.id,new.changed,new.state,NULL);
 END;
 CREATE TRIGGER IF NOT EXISTS log_transition AFTER UPDATE OF state ON ledger WHEN new.state<>old.state BEGIN
   INSERT INTO journal_events VALUES(new.id,new.changed,new.state,NULL);
 END;`)
}
export function journal(db,record,secret){
 const {id,role,engine,step,attempt}=record
 const context=JSON.stringify(['Tandem checkpoints v1',id,role,engine,step,attempt])
 const key=Buffer.from(secret,'hex')
 const encryption=hkdfSync('sha256',key,Buffer.from(id),'Tandem journal encryption v1',32)
 const continuation=createHmac('sha256',key).update(context).digest('hex')
 const aad=(phase,seq)=>Buffer.from(JSON.stringify([context,phase,seq]))
 const row=db.prepare('SELECT * FROM checkpoints WHERE id=?').get(id)
 let phase,seq=0,payload
 if(row){
  phase=row.phase;seq=row.seq
  const buf=Buffer.from(row.box)
  const open=createDecipheriv('aes-256-gcm',encryption,buf.subarray(0,12))
  open.setAAD(aad(phase,seq))
  open.setAuthTag(buf.subarray(12,28))
  payload=JSON.parse(Buffer.concat([open.update(buf.subarray(28)),open.final()]))
 }
 function save(next,num,text){
  // A different random nonce for each update, including phase-only transitions.
  const nonce=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',encryption,nonce)
  cipher.setAAD(aad(next,num))
  const data={...payload,text}
  const bytes=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()])
  const box=Buffer.concat([nonce,cipher.getAuthTag(),bytes])
  db.prepare('INSERT OR REPLACE INTO checkpoints VALUES (?,?,?,?,?)').run(id,next,num,Date.now(),box)
  payload=data;phase=next;seq=num
 }
 function verify(fingerprint){
  if(!/^[a-f0-9]{64}$/.test(fingerprint))throw Error('Invalid prompt fingerprint')
  if(payload){
   if(fingerprint!==payload.fingerprint)throw Error('Task changed')
  }else payload={ref:record.ref,fingerprint}
 }
 return {continuation,verify,
  get phase(){return phase},
  get seq(){return seq},
  get ref(){return payload?.ref},
  get text(){return payload?.text},
  checkpoint(n,text){
   if(!payload||!['progress',undefined].includes(phase)||n!==seq+1||n>1000)throw Error('Invalid sequence')
   save('progress',n,text)
  },
  stage(text){
   if(!payload||!['progress',undefined].includes(phase))throw Error('Already sealed')
   save('ready',seq,text)
  },
  sending(){
   if(phase!=='ready')throw Error('No staged result')
   // Commit before sending a single byte of the POST. A crash from here
   // onwards can only be resolved manually, never by retrying delivery.
   save('sending',seq,payload.text)
  }
 }
}

export function receipt(db,id){
 db.exec('BEGIN IMMEDIATE')
 try{
  db.prepare("UPDATE ledger SET state='submitted',changed=? WHERE id=?").run(Date.now(),id)
  db.prepare('DELETE FROM checkpoints WHERE id=?').run(id)
  db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
}
