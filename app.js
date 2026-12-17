import {render as people} from './people.js'
import {render as balance} from './balance.js'
import {render as ledger} from './ledger.js'
import {dashboard,selectStaff,orders,newNeed,attendance} from './dispatch.js'

const $=selector=>document.querySelector(selector)
const dialog=$('#dialog'),page=$('#page')
const paths={
home:'M3 10 12 3l9 7v10H3zM9 20v-7h6v7',users:'M15 21v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2M9 3a4 4 0 1 0 .01 0M16 4a4 4 0 0 1 0 7m1 4q4 1 4 6',
swap:'M3 7h17l-4-4m4 14H3l4 4',calendar:'M3 5h18v16H3Zm0 5h18M7 3v4m10-4v4M7 14h2m3 0h4m-9 4h2',clock:'M12 2a10 10 0 1 1-.01 0M12 6v6l4 2',chart:'M3 3v18h18M7 16v-5m5 5V6m5 10V9',list:'M7 5H4v16h16V5h-3M8 3h8v4H8Zm0 9h8m-8 4h6',pin:'M20 10q0 5-8 12-8-7-8-12a8 8 0 1 1 16 0M12 7a3 3 0 1 0 .01 0',plus:'M5 12h14M12 5v14',search:'M11 3a8 8 0 1 0 .01 0M17 17l5 5',chevron:'m9 6 6 6-6 6',down:'m6 9 6 6 6-6',arrow:'M3 12h18m-7-7 7 7-7 7',check:'m4 12 5 5L20 6',close:'M5 5l14 14M19 5 5 19',info:'M12 2a10 10 0 1 0 .01 0M12 11v6m0-10v.35',alert:'M2 21 12 3l10 18zM12 10v4m0 3v.3',export:'M4 15v6h16v-6M12 3v13m-5-5 5 5 5-5',filter:'M3 4h18l-7 8v7l-4 2v-9z',lock:'M4 10h16v11H4zM7 10V8a5 5 0 0 1 10 0v2M12 14v3',edit:'m3 21 2-6L17 3l4 4L9 19zM14 6l4 4',briefcase:'M3 7h18v13H3zM8 7V4h8v3M3 12q9 4 18 0M12 13v3',box:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10M8 5l9 4',spark:'M10 4Q10 12 2 13q8 1 8 9 1-8 9-9-8-1-9-9M19 2v6m-3-3h6'
}
function icon(name,size=18){return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]||paths.list}"/></svg>`}
const esc=x=>String(x??'').replace(/[&"'<>]/g,c=>({'&':'&amp;','"':'&quot;',"'":'&#39;','<':'&lt;','>':'&gt;'}[c]))
const money=n=>'¥'+Number(n).toFixed(2), hours=n=>String(+(n/60).toFixed(2))
function csv(filename,rows){
 const cell=x=>{let v=String(x??'');if(/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/.test(v)||/^[\t\r\n]/.test(v))v="'"+v
 return '"'+v.replaceAll('"','""')+'"'}
 const data='\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n'),a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
const nav={
 home:['调度工作台','home','查看用工缺口，按时段调配各事业部的钟点工。'],
 people:['人员与共享','users','原部门保留人员归属和自用班次，只开放可支援的时段。'],
 shifts:['调度单','swap','调入方发起申请并负责现场管理，调出方核实本人意愿。'],
 ledger:['核时与费用','chart','按实际工作分钟和约定时薪归集费用，供部门对账。'],
 balance:['综合工时','clock','综合工时岗位单独记录加班和调休，与钟点工费用分开。'],
 logs:['操作记录','list','查看共享、调度和核时的操作过程。综合工时审批记录见对应台账。'],
 match:['智能选人','spark','校验技能、培训、时段、冲突和预算。优先低时薪，其次近七天工时少者，再按工号排序。']
}
const roles=['永润智配','永联物业','永联文旅','集团人事']
let viewState={}
let role=roles[0], route='home',focus=null,s,busy=false,serial=0,noticeTimer
function toast(text){
 if(dialog.open){dialog.querySelector('.err').textContent=text;return}
 clearTimeout(noticeTimer);$('#toast').textContent=text;noticeTimer=setTimeout(()=>$('#toast').textContent='',2850)
}
function modal(title,html,actions='',width=580){
 dialog.style.width=width+'px'
 dialog.innerHTML=`<div class="between"><h2>${esc(title)}</h2><button class="btn sm" aria-label="关闭" data-close>${icon('close')}</button></div><div class="body">${html}</div><div class="err" role="alert"></div>${actions?`<div class="actions row">${actions}</div>`:''}`
 dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=close)
 if(!dialog.open)dialog.showModal()
 return dialog
}
function close(){dialog.close()}
async function call(op,payload={}){
 const result=await window.demo.send({...payload,op,role})
 if(!result?.ok)throw Error(result?.error||'无法处理当前操作')
 return result.data
}
async function mutate(op,payload={},msg='已保存'){
 if(busy){toast('上一项操作正在保存');return null}
 busy=true
 try{
   const r=await call(op,payload);close()
   if(op==='need'){focus=r.id;route='match'}
   if(op==='invite'){route='shifts';focus=payload.nid}
   if(['decide','cancel'].includes(op))focus=r.id
   if(['need','invite','attendance'].includes(op))window.scrollTo(0,0)
   if(op==='attendance'){route='ledger';focus=r.id}
   await refresh(true)
   toast(msg);return r
 }catch(e){toast(e.message);return null}finally{busy=false}
}
async function refresh(force=false){
 const id=++serial, fresh=await call('state')
 if(id!==serial||(!force&&dialog.open))return
 if(force||s?.rev!==fresh.rev||s?.balance_rev!==fresh.balance_rev||s.today!==fresh.today){
  if(force)viewState={}
  s=fresh;await draw()
 }
}
function go(name,id=null,newRole=role){
 if(busy)return
 close();viewState={};route=name;focus=Number.isInteger(id)?id:null;role=newRole
 window.scrollTo(0,0);draw().catch(e=>toast(e.message))
}
function context(){
 const w=id=>s.workers.find(x=>x.id===id),n=id=>s.needs.find(x=>x.id===id)
 return {s,role,focus,viewState,call,mutate,toast,modal,close,esc,money,hours,icon,go,csv,w,n,attend:id=>attendance(context(),id)}
}
function guide(){
 const items=[
 ['用一句话起草需求','试填中央厨房早班，或直接体验已有的 #1。','home',0],
 ['按空档选人','查看 #1 推荐和排除原因，发起调度。','match',0,1],
 ['物业确认 6 人','核对原班次与本人意愿，可逐人退回。','shifts',1,1],
 ['文旅确认 4 人','只确认本部门支援的 4 人。','shifts',2,1],
 ['用工方核时','模拟收班，修改首人到岗时间并填异常原因。','shifts',0,1],
 ['按实际工时对账','核查费用、临招参考和差额，导出明细。','ledger',0,1],
 ['人事复核综合工时','另看综合岗的零散加班、调休与周期预警。','balance',3]
 ]
 const d=modal('演练指引 · 一次清晨补岗',`<div class="notice">${demo.local?'本地服务连接同一演练库，可多端同步。重启默认服务可恢复样例。':'本标签页独立运行，切换身份可演练协作。刷新恢复样例，数据不会同步给他人。'} 仅用虚拟数据，勿录入真实个人信息。身份模拟，无真实打卡和工资发放。</div>${items.map(([a,b,k,r],i)=>`<button data-step="${i}" class="guideitem"><span class="tag good">0${i+1}</span><div class="grow"><b>${a}</b>　<span class="small accent">${roles[r]}</span><div class="muted small">${b}</div></div>${icon('chevron')}</button>`).join('')}`,
 demo.local?'':`<button data-reset class="btn">重新开始本页演练</button>`)
 d.querySelectorAll('[data-step]').forEach(el=>el.onclick=()=>{const [,,name,r,id]=items[el.dataset.step];go(name,id,roles[r]);if(el.dataset.step==='0')newNeed(context())})
 d.querySelector('[data-reset]')?.addEventListener('click',reset)
}
function reset(){if(confirm('清除本标签页的演练操作，恢复初始样例？'))location.reload()}
async function draw(){
 const ctx=context(),inbox=s.assignments.filter(a=>a.owner===role&&a.stage==='待确认').length
 const [title,,sub]=nav[route]
 $('#side').innerHTML=`<div class="logo row"><img src="./logo.svg" width="41" alt=""><div><b>永润智配</b><small>钟点工共享调度台</small></div></div><nav>${Object.entries(nav).slice(0,6).map(([k,[text,g]],i)=>`${i===0||i===3?`<div class="navgroup">${i?'统计与追踪':'用工协作'}</div>`:''}<button data-go="${k}" class="${(route==='match'?'home':route)===k?'on':''}">${icon(g,19)}${text}${k==='shifts'&&inbox?`<i>${inbox}</i>`:''}</button>`).join('')}</nav>
 <div class="foot"><div><span class="dot"></span>${demo.local?'本地服务 · 多端同步':'独立演练 · 刷新重置'}</div><p>仅供演示，全部为合成数据<br>请勿输入真实个人信息</p>${demo.local?'':'<button id="reset">重置演练</button>'}</div>`
 $('#side').querySelectorAll('[data-go]').forEach(el=>el.onclick=()=>go(el.dataset.go))
 $('#reset')?.addEventListener('click',reset)
 $('#top').innerHTML=`<div class="row"><span class="brand-mini">用工调度</span><span class="crumb muted small">${icon('chevron',14)}　${title}</span><span class="tag good">合成数据</span></div>
 <div class="rolepanel row"><span class="muted small">模拟身份</span><div class="seg">${roles.map(x=>`<button data-role="${x}" class="${role===x?'active':''}">${x}</button>`).join('')}</div></div>
 <button class="guide row">${icon('info',17)} 演练指引</button>`
 $('.guide').onclick=guide
 $('#top').querySelectorAll('button[data-role]').forEach(el=>el.onclick=()=>{
  const r=el.dataset.role, pending=s.assignments.find(a=>a.owner===r&&a.stage==='待确认')
  if(pending&&['home','match','shifts'].includes(route))go('shifts',pending.nid,r)
  else go(route==='match'?'home':route,route==='shifts'?focus:null,r)
 })
 const add=role!==roles[3]&&['home','shifts'].includes(route)
 $('#head').innerHTML=`<div class="between"><div><h1>${title}</h1><p class="muted">${sub}</p></div>${add?`<button class="btn primary" id="new">${icon('plus')}发布用工需求</button>`:''}</div>`
 $('#new')?.addEventListener('click',()=>newNeed(ctx))
 // 保留人员筛选及核时对账范围。异步页面使用新节点，迟到响应不会覆盖当前页。
 const reuse=['people','ledger'].includes(route)&&page.firstElementChild?.dataset.route===route
 const container=reuse?page.firstElementChild:document.createElement('div')
 container.dataset.route=route
 if(!reuse)page.replaceChildren(container)
 await ({home:dashboard,people,shifts:orders,ledger,balance,logs,match:selectStaff})[route](container,ctx)
}
function logs(el,{s}){
 el.innerHTML=`<div class="card stack pad"><div class="between wrap"><h2>钟点工调度流水</h2><div class="row wrap"><input placeholder="搜索部门、操作或工号" aria-label="搜索记录"><button class="btn">${icon('export')}导出记录</button></div></div><div class="table-wrap"><table style="min-width:540px"><thead><tr><th>时间</th><th>操作部门</th><th>操作内容</th></tr></thead><tbody></tbody></table></div></div>`
 const q=el.querySelector('input'),data=()=>s.logs.filter(l=>(l.role+l.text+l.at).includes(q.value.trim()))
 q.value=viewState.query||''
 q.addEventListener('input',()=>{viewState.query=q.value})
 q.oninput=()=>el.querySelector('tbody').innerHTML=data().map(l=>`<tr><td style="white-space:nowrap">${esc(l.at)}</td><td style="white-space:nowrap"><span class="tag blue">${esc(l.role)}</span></td><td>${esc(l.text)}</td></tr>`).join('')||'<tr><td colspan="3" class="empty">没有匹配的记录</td></tr>'
 q.oninput();el.querySelector('button').onclick=()=>csv('调度流水.csv',[['时间','部门','操作'],...data().map(l=>[l.at,l.role,l.text])])
}
try{
 await demo.ready; await refresh(true)
 $('#load').hidden=true;$('#app').hidden=false
 if(demo.local)setInterval(async()=>{
  if(busy||dialog.open||document.hidden)return
  try{await refresh()}catch{toast('本地服务连接中断，正在重试')}
 },3000)
}catch(e){console.error(e);$('#progress').textContent='无法启动演练，请检查网络与服务后重试。';$('#load button').hidden=false}
