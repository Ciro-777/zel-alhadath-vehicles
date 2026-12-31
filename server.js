const http=require('http'),fs=require('fs'),path=require('path');
const PORT=process.env.PORT||3000, ADMIN_PIN=process.env.ADMIN_PIN||'1234';
const DB=path.join(__dirname,'data.json');
let db={movements:[]};
try{db=JSON.parse(fs.readFileSync(DB,'utf8'))}catch(e){}
const GH_TOKEN=process.env.GITHUB_TOKEN||'',GH_REPO=process.env.GITHUB_REPO||'Ciro-777/zel-alhadath-attendance-data',GH_PATH='vehicles.json';
let ghSha=null,saveQueue=Promise.resolve(),ghLoaded=!process.env.GITHUB_TOKEN,lastSave='none';
const ghHeaders={'Authorization':'Bearer '+GH_TOKEN,'Accept':'application/vnd.github+json','User-Agent':'zel-alhadath-vehicles'};
async function ghLoad(){
 if(!GH_TOKEN){ghLoaded=true;return}
 for(let attempt=1;attempt<=5;attempt++){
  try{
   const r=await fetch(`https://api.github.com/repos/${GH_REPO}/contents/${GH_PATH}`,{headers:ghHeaders});
   if(r.status===404){ghLoaded=true;console.log('No remote data yet');return}
   if(r.ok){
    const j=await r.json();ghSha=j.sha;
    db=JSON.parse(Buffer.from(j.content,'base64').toString('utf8'));
    ghLoaded=true;console.log('Loaded remote data');return;
   }
   console.log('ghLoad failed',r.status,'attempt',attempt);
  }catch(e){console.log('ghLoad error',e.message,'attempt',attempt)}
  await new Promise(res=>setTimeout(res,attempt*2000));
 }
 console.log('ghLoad FAILED after retries - remote saves disabled to protect data');
}
async function ghSave(){
 if(!GH_TOKEN)return;
 if(!ghLoaded)throw new Error('remote data not loaded');
 const content=Buffer.from(JSON.stringify(db,null,2)).toString('base64');
 for(let attempt=0;attempt<3;attempt++){
  const body={message:'Update vehicles data',content};
  if(ghSha)body.sha=ghSha;
  const r=await fetch(`https://api.github.com/repos/${GH_REPO}/contents/${GH_PATH}`,{method:'PUT',headers:{...ghHeaders,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(r.ok){const j=await r.json();ghSha=j.content.sha;lastSave=new Date().toISOString();return}
  if(r.status===409||r.status===422){
   const g=await fetch(`https://api.github.com/repos/${GH_REPO}/contents/${GH_PATH}`,{headers:ghHeaders});
   if(g.ok){ghSha=(await g.json()).sha;continue}
  }
  const t=await r.text();console.log('ghSave failed',r.status,t);throw new Error('ghSave '+r.status);
 }
}
const save=()=>{try{fs.writeFileSync(DB,JSON.stringify(db,null,2))}catch(e){}
 saveQueue=saveQueue.then(ghSave);saveQueue.catch(()=>{});return saveQueue};
const send=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'});res.end(JSON.stringify(obj))};
const body=req=>new Promise(r=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>{try{r(JSON.parse(d||'{}'))}catch(e){r({})}})});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png'};
const cleanMov=b=>({
 direction:['in','out'].includes(b.direction)?b.direction:'in',
 vehicleType:String(b.vehicleType||'وانيت').trim(),
 driver:String(b.driver||'').trim(),
 plate:String(b.plate||'').trim(),
 loadFrom:String(b.loadFrom||'').trim(),
 unloadAt:String(b.unloadAt||'').trim(),
 stands:Array.isArray(b.stands)?b.stands.map(s=>String(s).trim()).filter(Boolean):String(b.stands||'').split(/[,،\n]/).map(s=>s.trim()).filter(Boolean),
 notes:String(b.notes||'').trim()
});
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://x');
 if(req.method==='OPTIONS')return send(res,200,{ok:true});
 if(url.pathname.startsWith('/api/')){
  const b=req.method==='POST'?await body(req):{};
  if(url.pathname==='/api/health')return send(res,200,{ok:true,ghLoaded,lastSave,employees:db.employees?db.employees.length:undefined,records:db.records?db.records.length:undefined,movements:db.movements?db.movements.length:undefined});
  if(b.adminPin!==ADMIN_PIN&&url.searchParams.get('adminPin')!==ADMIN_PIN)return send(res,401,{error:'رقم المدير غلط'});
  if(url.pathname==='/api/movements'&&req.method==='GET')return send(res,200,{movements:[...db.movements].reverse()});
  if(url.pathname==='/api/movements'&&req.method==='POST'){
   const m=cleanMov(b);
   if(!m.driver)return send(res,400,{error:'اسم السائق مطلوب'});
   const rec={id:Date.now(),at:new Date().toISOString(),...m};
   db.movements.push(rec);try{await save()}catch(e){return send(res,500,{error:'الحفظ فشل، حاول تاني'})}return send(res,200,{ok:true,movement:rec});
  }
  if(url.pathname==='/api/movements/update'&&req.method==='POST'){
   const i=db.movements.findIndex(m=>m.id===b.id);
   if(i<0)return send(res,404,{error:'الحركة مش موجودة'});
   const m=cleanMov(b);
   if(!m.driver)return send(res,400,{error:'اسم السائق مطلوب'});
   db.movements[i]={...db.movements[i],...m};try{await save()}catch(e){return send(res,500,{error:'الحفظ فشل، حاول تاني'})}return send(res,200,{ok:true});
  }
  if(url.pathname==='/api/movements/delete'&&req.method==='POST'){
   db.movements=db.movements.filter(m=>m.id!==b.id);try{await save()}catch(e){return send(res,500,{error:'الحفظ فشل، حاول تاني'})}return send(res,200,{ok:true});
  }
  if(url.pathname==='/api/export.csv'&&req.method==='GET'){
   const rows=[['التاريخ والوقت','الاتجاه','نوع العربية','السائق','رقم اللوحة','تحميل من','تنزيل في','الاستاندات','ملاحظات']];
   db.movements.forEach(m=>rows.push([m.at,m.direction==='in'?'دخول':'خروج',m.vehicleType,m.driver,m.plate,m.loadFrom,m.unloadAt,(m.stands||[]).join(' - '),m.notes]));
   const csv='\ufeff'+rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\n');
   res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename=vehicles.csv'});return res.end(csv);
  }
  return send(res,404,{error:'غير موجود'});
 }
 let file=url.pathname==='/'?'index.html':url.pathname.slice(1);
 file=path.join(__dirname,'public',path.basename(file));
 fs.readFile(file,(e,data)=>{if(e){res.writeHead(404);return res.end('Not found')}
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'text/plain'});res.end(data)});
});
ghLoad().then(()=>server.listen(PORT,()=>console.log('Vehicles app on port '+PORT)));
