require('dotenv').config();
const express=require('express'),multer=require('multer'),crypto=require('crypto'),fs=require('fs'),path=require('path'),nodemailer=require('nodemailer');
const E=process.env,PORT=E.PORT||3000,BASE=(E.BASE_URL||`http://localhost:${PORT}`).replace(/\/$/,''),SK=E.PAYSTACK_SECRET_KEY;
if(!E.ADMIN_PASSWORD){console.error('Set ADMIN_PASSWORD in .env');process.exit(1)}
const SECRET=E.SESSION_SECRET||crypto.randomBytes(32).toString('hex'),SHIP=2500,STAT=['Pending','Processing','Shipped','Delivered'];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),naira=n=>'₦'+Number(n).toLocaleString('en-NG');
/* ---- storage (JSON file; swap for SQLite/Postgres when you grow) ---- */
const FILE=path.join(__dirname,'data','db.json');
let db=fs.existsSync(FILE)?JSON.parse(fs.readFileSync(FILE,'utf8')):{products:JSON.parse(fs.readFileSync(path.join(__dirname,'data','seed.json'),'utf8')),orders:[]};
const save=()=>{fs.writeFileSync(FILE+'.tmp',JSON.stringify(db,null,1));fs.renameSync(FILE+'.tmp',FILE)};save();
/* ---- email ---- */
const tx=E.SMTP_HOST?nodemailer.createTransport({host:E.SMTP_HOST,port:+E.SMTP_PORT||587,auth:E.SMTP_USER?{user:E.SMTP_USER,pass:E.SMTP_PASS}:undefined}):null;
async function mail(to,subject,html){if(!to)return;if(!tx){console.log(`[email → ${to}] ${subject}`);return}try{await tx.sendMail({from:E.MAIL_FROM,to,subject,html})}catch(e){console.error('Email failed:',e.message)}}
const lines=o=>o.items.map(i=>`<li>${i.q}× ${esc(i.name)} (${esc(i.sz)}) — ${naira(i.price*i.q)}</li>`).join('');
/* ---- paystack ---- */
const ps=(p,o={})=>fetch('https://api.paystack.co'+p,{...o,headers:{Authorization:'Bearer '+SK,'Content-Type':'application/json'}}).then(r=>r.json());
function markPaid(o){if(o.paid)return;o.paid=true;o.paidAt=Date.now();o.status='Pending';save();
 mail(o.email,`Your Velvet Bloom order ${o.id} is confirmed 🌸`,`<h2>Thank you, ${esc(o.name)}!</h2><p>We've received your payment of <b>${naira(o.total)}</b> and your order is now being processed.</p><ul>${lines(o)}</ul><p>Delivery to: ${esc(o.address)}</p>`);
 if(E.ADMIN_EMAIL)mail(E.ADMIN_EMAIL,`New paid order ${o.id} (${naira(o.total)})`,`<p>${esc(o.name)} · ${esc(o.phone)} · ${esc(o.email)}</p><ul>${lines(o)}</ul><p>${esc(o.address)}</p>`)}
const pub=o=>({id:o.id,name:o.name,email:o.email,total:o.total,status:o.status,paid:o.paid});
/* ---- auth ---- */
const tok=()=>crypto.createHmac('sha256',SECRET).update('admin').digest('hex');
const cookie=req=>Object.fromEntries((req.headers.cookie||'').split(';').map(c=>c.trim().split('=')).filter(c=>c[0]));
const same=(a,b)=>{const x=crypto.createHash('sha256').update(String(a)).digest(),y=crypto.createHash('sha256').update(String(b)).digest();return crypto.timingSafeEqual(x,y)};
const admin=(req,res,next)=>same(cookie(req).vb_admin||'',tok())?next():res.status(401).json({error:'Not logged in'});
const tries={};
/* ---- app ---- */
const app=express();app.disable('x-powered-by');
app.use(express.json({limit:'100kb',verify:(req,_,buf)=>req.raw=buf}));
app.use(express.static(path.join(__dirname,'public')));
app.get('/admin',(_,res)=>res.sendFile(path.join(__dirname,'public','admin.html')));
app.get('/api/products',(_,res)=>res.json(db.products));
app.post('/api/checkout',async(req,res)=>{try{
 const c=req.body.customer||{},items=[];
 if(!c.name||!/\S+@\S+\.\S+/.test(c.email||'')||!c.phone||!c.address)return res.status(400).json({error:'Please complete all your details.'});
 for(const it of req.body.items||[]){const p=db.products.find(x=>x.id===it.id),q=Math.floor(+it.q);
  if(!p||!(q>=1&&q<=20))return res.status(400).json({error:'A product in your bag is no longer available.'});
  items.push({id:p.id,name:p.name,sz:String(it.sz||'').slice(0,20),q,price:p.price})}
 if(!items.length)return res.status(400).json({error:'Your bag is empty.'});
 const total=items.reduce((a,i)=>a+i.price*i.q,0)+SHIP,id='VB-'+crypto.randomBytes(5).toString('hex').toUpperCase();
 const o={id,name:String(c.name).slice(0,100),email:String(c.email).slice(0,120),phone:String(c.phone).slice(0,30),address:String(c.address).slice(0,300),items,total,status:'Awaiting payment',paid:false,at:Date.now()};
 db.orders.push(o);save();
 if(!SK)return res.json({reference:id,url:`${BASE}/?reference=${id}`,demo:true});
 const d=await ps('/transaction/initialize',{method:'POST',body:JSON.stringify({email:o.email,amount:total*100,reference:id,currency:'NGN',callback_url:BASE+'/'})});
 if(!d.status)return res.status(502).json({error:'Payment service is unavailable. Please try again.'});
 res.json({reference:id,url:d.data.authorization_url})}catch(e){console.error(e);res.status(500).json({error:'Something went wrong.'})}});
app.get('/api/verify/:ref',async(req,res)=>{try{const o=db.orders.find(x=>x.id===req.params.ref);if(!o)return res.status(404).json({error:'Order not found'});
 if(!o.paid){if(!SK)markPaid(o);else{const d=await ps('/transaction/verify/'+encodeURIComponent(o.id));if(d.status&&d.data.status==='success'&&d.data.amount===o.total*100)markPaid(o)}}
 res.json(pub(o))}catch(e){res.status(500).json({error:'Could not verify payment'})}});
app.post('/api/webhook',(req,res)=>{if(!SK)return res.sendStatus(404);
 const sig=crypto.createHmac('sha512',SK).update(req.raw||'').digest('hex');if(sig!==req.headers['x-paystack-signature'])return res.sendStatus(401);
 const ev=req.body,o=ev.event==='charge.success'&&db.orders.find(x=>x.id===ev.data.reference);if(o&&ev.data.amount===o.total*100)markPaid(o);res.sendStatus(200)});
app.get('/api/orders/:ref/status',(req,res)=>{const o=db.orders.find(x=>x.id===req.params.ref);o?res.json(pub(o)):res.status(404).json({error:'Not found'})});
/* ---- admin API ---- */
app.post('/api/admin/login',(req,res)=>{const k=req.ip,t=tries[k]=(tries[k]||[]).filter(x=>Date.now()-x<9e5);
 if(t.length>=10)return res.status(429).json({error:'Too many attempts. Try later.'});
 if(!same(req.body.password||'',E.ADMIN_PASSWORD)){t.push(Date.now());return res.status(401).json({error:'Wrong password'})}
 res.setHeader('Set-Cookie',`vb_admin=${tok()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${BASE.startsWith('https')?'; Secure':''}`);res.json({ok:true})});
app.post('/api/admin/logout',(_,res)=>{res.setHeader('Set-Cookie','vb_admin=; Max-Age=0; Path=/');res.json({ok:true})});
app.get('/api/admin/me',admin,(_,res)=>res.json({ok:true}));
const up=multer({storage:multer.diskStorage({destination:path.join(__dirname,'public','uploads'),filename:(_,f,cb)=>cb(null,crypto.randomBytes(8).toString('hex')+({'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'}[f.mimetype]||'.bin'))}),limits:{fileSize:5e6},fileFilter:(_,f,cb)=>cb(null,['image/jpeg','image/png','image/webp'].includes(f.mimetype))});
app.post('/api/admin/products',admin,up.single('image'),(req,res)=>{const b=req.body,price=Math.round(+b.price);
 if(!b.name||!(price>0))return res.status(400).json({error:'Name and a valid price are required.'});
 const p={id:'p'+Date.now(),name:b.name.slice(0,100),cat:(b.cat||'Dresses').slice(0,40),price,sizes:b.sizes||'S,M,L,XL',tag:(b.tag||'').slice(0,20),emoji:b.emoji||'👗',desc:(b.desc||'').slice(0,600),bg:'#f6b8cb'};
 if(req.file)p.img='/uploads/'+req.file.filename;db.products.unshift(p);save();res.json(p)});
app.delete('/api/admin/products/:id',admin,(req,res)=>{const i=db.products.findIndex(p=>p.id===req.params.id);if(i<0)return res.sendStatus(404);
 const[p]=db.products.splice(i,1);if(p.img)fs.unlink(path.join(__dirname,'public','uploads',path.basename(p.img)),()=>{});save();res.json({ok:true})});
app.get('/api/admin/orders',admin,(_,res)=>res.json(db.orders.filter(o=>o.paid).sort((a,b)=>b.at-a.at)));
app.patch('/api/admin/orders/:id',admin,(req,res)=>{const o=db.orders.find(x=>x.id===req.params.id);if(!o||!STAT.includes(req.body.status))return res.sendStatus(400);
 o.status=req.body.status;save();const m={Processing:'is being prepared',Shipped:'has shipped 🚚',Delivered:'was delivered 💖'}[o.status];
 if(m)mail(o.email,`Order ${o.id} ${m}`,`<p>Hi ${esc(o.name)}, your order <b>${esc(o.id)}</b> ${m}.</p>`);res.json(pub(o))});
app.use((e,_,res,__)=>{console.error(e.message);res.status(400).json({error:'Upload failed (images only, max 5MB).'})});
app.listen(PORT,()=>console.log(`Velvet Bloom running at ${BASE}  ·  Admin: ${BASE}/admin  ·  Payments: ${SK?'Paystack LIVE/TEST':'DEMO mode (no charge)'}`));
