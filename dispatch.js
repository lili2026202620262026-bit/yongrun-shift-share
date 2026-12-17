const mins=t=>+t.slice(0,2)*60 + +t.slice(3,5)
const length=n=>mins(n.end)-mins(n.start)
const cost=(rate,m)=>Math.round(Math.round(rate*100)*m/60)/100
const all=(s,n)=>s.assignments.filter(a=>a.nid===n.id)
const waiting=a=>a.stage==='待确认',scheduled=a=>a.stage==='已排班',done=a=>a.stage==='已核时'
const held=a=>waiting(a)||scheduled(a)||done(a)
const gap=(s,n)=>n.status==='关闭'?0:Math.max(0,n.qty-all(s,n).filter(held).length)
const day=(s,n)=>n.date===s.tomorrow?'明天':n.date===s.today?'今天':n.date.slice(5)
const price=x=>'¥'+Number(x.toFixed(2)).toLocaleString('zh-CN',{maximumFractionDigits:2})
function bars({s,n},wid,date,full=false){
 const blocks=s.slots.filter(t=>t.wid===wid&&t.date===date)
 const assigned=s.assignments.filter(a=>a.wid===wid&&held(a)&&n(a.nid).date===date)
 const bar=(t,cl,what)=>`<i class="${cl}" style="left:${mins(t.start)/14.4}%;width:${length(t)/14.4}%" title="${what} ${t.start}–${t.end}">${full&&length(t)>=240?t.start.slice(0,2)+'–'+t.end.slice(0,2):''}</i>`
 return `<div class="lane">${blocks.map(t=>bar(t,t.kind==='共享'?'':'own',t.kind)).join('')}${assigned.map(a=>bar(n(a.nid),'held',a.stage)).join('')}</div>`
}
const legend=`<div class="row legend wrap"><span><i style="background:#9cc7ff"></i>共享</span><span><i style="background:#245eba"></i>自用</span><span><i style="background:#e29b42"></i>已占用</span></div>`
const ticks=`<div class="ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>`
function bind(el,{go,role}){
 el.querySelectorAll('[data-link]').forEach(b=>b.onclick=()=>go(b.dataset.link,+b.dataset.id||null,b.dataset.as||role))
}
function action(ctx,n){
 const {role,s}=ctx,rows=all(s,n)
 if(n.dept!==role)return ['shifts','查看调度单']
 if(gap(s,n))return ['match','智能选人']
 if(rows.some(waiting))return ['shifts','查看确认进度']
 if(rows.some(scheduled))return ['shifts','去核时']
 return ['ledger','查看费用']
}
export async function dashboard(el,ctx){
 const {role,s,esc,icon,call,w}=ctx,open=s.needs.filter(n=>n.status==='开放')
 const n=open.find(t=>t.dept===role)||open[0]
 if(!n){el.innerHTML='<div class="card empty">暂无开放的用工需求。</div>';return}
 const m=await call('match',{nid:n.id}),rows=all(s,n).filter(held)
 const picks=m.candidates.filter(c=>c.selected).map(c=>w(c.wid))
 const list=[...rows.map(a=>w(a.wid)),...picks]
 const example=list.filter(x=>s.slots.some(t=>t.wid===x.id&&t.date===n.date&&t.kind==='自用'))
 const shown=[...new Set([example[0],example.find(x=>x.dept!==example[0]?.dept),...example,...list].filter(Boolean))].slice(0,3)
 const actual=rows.filter(done)
 const estimate=rows.reduce((v,a)=>v+(done(a)?a.cost:cost(a.rate,length(n))),m.estimate)
 const other=rows.reduce((v,a)=>v+cost(n.market,done(a)?a.minutes:length(n)),m.estimate+m.saving)
 const diff=other-estimate,max=Math.max(estimate,other,1),remaining=gap(s,n)
 const [to,label]=action(ctx,n)
 const status=remaining?'尚缺':rows.some(waiting)?'待确认':rows.some(scheduled)?'待核时':'已核时'
 const count=remaining||rows.filter(waiting).length||rows.filter(scheduled).length||actual.length
 const needLabel=x=>gap(s,x)?'待补 '+gap(s,x)+' 人':all(s,x).some(waiting)?'待确认':all(s,x).some(scheduled)?'待核时':'已核时'
 const fmt=x=>x.start+'–'+x.end
 const inbox=s.assignments.filter(a=>a.owner===role&&waiting(a))
 el.innerHTML=`<div class="stack">${inbox.length?`<div class="tipbox">${icon('swap')} 其他部门希望调用本部 ${inbox.length} 人，请先确认本人意愿。<button class="btn primary sm" data-link="shifts" data-id="${inbox[0].nid}">去确认</button></div>`:''}
 <div class="dash">
 <section class="feature">
 <div><div class="row"><span class="tag chip">${n.dept}　#${n.id}</span><span class="faint">${day(s,n)} · ${n.date.slice(5).replace('-',' 月 ')} 日</span></div>
 <h2>${esc(n.site)} · ${n.job}${mins(n.start)<600?'早班':mins(n.start)<720?'午班':mins(n.start)<1020?'下午班':'晚班'}</h2>
 <div class="row faint">${icon('clock',16)} ${fmt(n)}　每人 ${ctx.hours(length(n))} 小时</div></div>
 <div class="row"><span class="faint">${status}</span><span class="metric">${count}</span> 人　<span class="faint">预算上限 ${n.cap} 元 / 小时</span></div>
 <div class="row"><button class="btn" data-link="${to}" data-id="${n.id}">${icon(to==='match'?'spark':'list')}${label}${icon('arrow',16)}</button><button class="btn soft" data-link="${to==='shifts'?'people':'shifts'}" data-id="${n.id}">${to==='shifts'?'人员与共享':'查看调度单'}</button></div>
 </section>
 <section class="card compare"><div class="between"><h2>同工时费用对比</h2><span class="tag good">${list.length} 人 · ${actual.length===list.length&&list.length?'已核时':'测算'}</span></div>
 <div><div class="between"><span>内部共享 <span class="small muted">按约定时薪</span></span><b class="accent">${price(estimate)}</b></div><div class="line"><i style="width:${estimate/max*100}%"></i></div></div>
 <div><div class="between"><span>临招参考 <span class="small muted">${n.market} 元 / 小时</span></span><b>${price(other)}</b></div><div class="line other"><i style="width:${other/max*100}%"></i></div></div>
 <div class="notice between"><span>${diff>=0?'参考差额':'超出参考'}</span><strong>${price(Math.abs(diff))}</strong></div>
 <div class="muted small">已核人员按实计，其余按计划时长测算，仅供比价。</div></section>
 <section class="card dash-list"><div class="between"><h2>开放需求 <span class="muted small">　${open.length} 单</span></h2><button class="splitbtn" data-link="shifts">全部调度单 ${icon('chevron',15)}</button></div>
 ${open.map(x=>`<button class="demand" data-link="shifts" data-id="${x.id}"><span class="badge">${icon(x.job==='分拣'?'box':x.job==='保洁'?'spark':'briefcase',22)}</span><div class="grow"><b>${esc(x.site)} · ${x.job}</b><div class="muted small">${x.dept}　${day(s,x)} ${fmt(x)}</div></div><span class="tag ${gap(s,x)?'warn':'good'}">${needLabel(x)}</span>${icon('chevron',16)}</button>`).join('')}</section>
 <section class="card roster stack"><div class="between"><h2>${day(s,n)}的支援时段</h2><button data-link="people" class="splitbtn">人员与共享 ${icon('chevron',15)}</button></div>
 <div class="row"><div class="who small muted">人员示例</div><div class="grow">${ticks}</div></div>
 ${shown.map(x=>`<div class="row"><div class="who small"><b>${esc(x.name)}</b><div class="muted">${x.dept}</div></div><div class="grow">${bars(ctx,x.id,n.date,true)}</div></div>`).join('')||'<div class="empty">暂无可支援人员</div>'}
 ${legend}</section>
 </div></div>`
 bind(el,ctx)
}

export async function selectStaff(el,ctx){
 const {s,role,n:need,focus,call,w,icon,esc,mutate,go,money}=ctx,n=need(focus)
 if(!n||n.status==='关闭'){go('shifts');return}
 const {candidates,gap:vacancies}=await call('match',{nid:n.id})
 const yes=candidates.filter(c=>c.eligible),no=candidates.filter(c=>!c.eligible)
 const snapshot=ctx.viewState
 const choices=yes.filter(c=>snapshot.selected?snapshot.selected.has(c.wid):c.selected)
 let picked=new Set(choices.map(c=>c.wid)),eligible=snapshot.eligible??true
 el.innerHTML=`<div class="stack"><div class="summaryline between wrap"><div><h2>#${n.id}　${esc(n.site)} · ${n.job}　${n.date}　${n.start}–${n.end}</h2><div style="margin-top:4px">${n.dept}　需 ${n.qty} 人　还可申请 ${vacancies} 人　预算 ≤ ${n.cap} 元 / 小时</div></div><button class="btn sm" data-link="shifts" data-id="${n.id}">查看调度单 ${icon('arrow',16)}</button></div>
 <div class="card"><div class="between pad wrap"><div class="seg"><button id="yes" class="active">可支援 ${yes.length} 人</button><button id="no">未入选 ${no.length} 人</button></div>${legend}<button class="splitbtn" id="restore">恢复推荐</button></div>
 <div class="table-wrap"><table class="picker" style="min-width:735px"><thead><tr><th>选择</th><th>人员 / 工号</th><th>归属部门</th><th>约定时薪</th><th>近 7 天</th><th style="width:24%">${ticks}</th><th>判断依据</th></tr></thead><tbody></tbody></table></div></div>
 <div class="summaryline between wrap" style="position:sticky;bottom:var(--stick,12px);z-index:1"><div id="total"></div><button class="btn" id="invite">发起调度 ${icon('arrow')}</button></div></div>`
 bind(el,ctx)
 const q=t=>el.querySelector(t)
 function sum(){
  snapshot.selected=new Set(picked);snapshot.eligible=eligible
  const selected=[...picked], total=selected.reduce((v,id)=>v+cost(w(id).rate,length(n)),0),diff=cost(n.market,length(n))*selected.length-total
  q('#total').innerHTML=`<span class="priceitem">已选 <b>${picked.size}</b> / ${vacancies} 人</span><span class="priceitem">预计费用 <b>${money(total)}</b></span><span class="priceitem">同工时差额 ${money(diff)}</span>`
  q('#invite').disabled=!picked.size||role!==n.dept||picked.size>vacancies
 }
 function display(){
  q('#yes').classList.toggle('active',eligible);q('#no').classList.toggle('active',!eligible)
  q('tbody').innerHTML=(eligible?yes:no).map(c=>{
   const x=w(c.wid)
   return `<tr class="${picked.has(x.id)?'chosen':''}"><td><input type="checkbox" aria-label="选择 ${esc(x.code)}" value="${x.id}" ${picked.has(x.id)?'checked':''} ${c.eligible?'':'disabled'}></td><td><b>${esc(x.name)}</b><div class="muted small">${esc(x.code)}</div></td><td>${x.dept}</td><td>${price(x.rate)}</td><td>${c.hours} h</td><td>${bars(ctx,x.id,n.date)}</td><td class="small ${c.eligible?'accent':'danger'}">${esc(c.reason)}</td></tr>`
  }).join('')||'<tr><td colspan="7" class="empty">暂无人员，请核对需求或联系其他部门开放时段。</td></tr>'
  q('tbody').onchange=e=>{
   const box=e.target,id=+box.value
   if(box.checked&&picked.size>=vacancies){box.checked=false;ctx.toast('已达到当前需求人数，请先取消其他人');return}
   if(box.checked)picked.add(id);else picked.delete(id)
   box.closest('tr').classList.toggle('chosen',box.checked);sum()
  }
  sum()
 }
 q('#yes').onclick=()=>{eligible=true;display()}
 q('#no').onclick=()=>{eligible=false;display()}
 q('#restore').onclick=()=>{picked=new Set(yes.filter(c=>c.selected).map(c=>c.wid));eligible=true;display()}
 q('#invite').onclick=()=>{
  const wids=[...picked], groups=s.depts.map(d=>[d,wids.filter(id=>w(id).dept===d).length]).filter(x=>x[1])
  const d=ctx.modal('确认发起调度',`<div class="stack"><h3>${esc(n.site)} · ${n.job}　${n.date}　${n.start}–${n.end}</h3>${groups.map(([dept,num])=>`<div class="between"><b>${dept}</b><span class="tag blue">${num} 人</span></div>`).join('')}<div class="notice">发送后暂时锁定对应时段。原部门核实本人意愿后才排班，${n.dept}负责现场管理、核时和费用核对。</div></div>`,`<button class="btn" data-close>返回调整</button><button class="btn primary" id="send">发送 ${wids.length} 人申请</button>`)
  d.querySelector('#send').onclick=()=>mutate('invite',{nid:n.id,wids},'已发送，等待原部门确认')
 }
 display()
}

export function orders(el,ctx){
 const {s,role,focus,esc,icon,w,go,modal,mutate}=ctx
 let {view,id=focus,only=false}=ctx.viewState
 if(!view)view=s.needs.find(n=>n.id===id)?.status||'开放'
 function paint(){
 const priority=t=>all(s,t).some(a=>waiting(a)&&a.owner===role)?2:t.dept===role?1:0
 const list=s.needs.filter(n=>n.status===view).sort((a,b)=>priority(b)-priority(a))
 const n=list.find(t=>t.id===id)||list[0]
 id=n?.id
 Object.assign(ctx.viewState,{view,id,only})
 const title=x=>`#${x.id}　${esc(x.site)} · ${x.job}　${x.date}　${x.dept}${priority(x)===2?'　待我确认':''}`
 el.innerHTML=`<div class="stack"><div class="between wrap"><div class="seg"><button data-tab="开放" class="${view==='开放'?'active':''}">开放中 ${s.needs.filter(t=>t.status==='开放').length}</button><button data-tab="关闭" class="${view==='关闭'?'active':''}">已关闭</button></div><select class="grow" id="choose" aria-label="选择用工需求">${list.map(x=>`<option value="${x.id}" ${x.id===id?'selected':''}>${title(x)}</option>`).join('')}</select></div><div class="stack" id="detail"></div></div>`
 const q=t=>el.querySelector(t)
 el.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{view=b.dataset.tab;only=false;paint()})
 q('#choose').onchange=e=>{ctx.go("shifts",+e.target.value)}
 if(!n){q('#detail').innerHTML='<div class="card empty">当前分类暂无需求。</div>';return}
 const rows=all(s,n),mine=n.dept===role,records=only?rows.filter(a=>a.owner===role):rows
 const pending=rows.filter(waiting),here=pending.filter(a=>a.owner===role),due=rows.filter(scheduled),completed=rows.filter(done)
 const remaining=gap(s,n),owner=pending[0]?.owner
 const next=here.length?['请逐人确认是否愿意支援，原班次与约定时薪保持不变。','核实意愿并确认','review']:
 pending.length?[`等待 ${[...new Set(pending.map(a=>a.owner))].join('、')} 确认。可在同一页切换模拟身份。`,'切换至'+owner,'switch']:
 due.length?[`已排班 ${due.length} 人。${n.dept}负责现场管理、登记出勤和费用核对。`,mine?'登记实际工时':'切换至'+n.dept,mine?'attend':'return']:
 remaining?[`还需补充 ${remaining} 人。仅用工部门可向原部门发起申请。`,mine?'智能选人':'切换至'+n.dept,mine?'match':'return']:
 ['本单已无待处理人员，查看核时结果及同工时对照。','核时与费用','ledger']
 q('#detail').innerHTML=`<section class="card scard stack"><div class="between bar"><div><h2>#${n.id}　${esc(n.site)} · ${n.job}　<span class="tag blue">${n.dept}</span></h2><p class="muted" style="margin-top:7px">${n.date}　${n.start}–${n.end}　需 ${n.qty} 人　预算 ≤ ${n.cap} 元 / 小时　临招参考 ${n.market} 元 / 小时</p></div>
 <div class="row wrap">${completed.length?'<button class="btn sm" id="bill">查看对账</button>':''}${mine&&remaining&&rows.length?'<button class="btn sm" id="extra">补充选人</button>':''}${mine&&!pending.length&&!due.length&&view==='开放'?'<button class="btn sm" id="finish">关闭需求</button>':''}</div></div>
 ${n.note?`<p class="muted small">${esc(n.note)}</p>`:''}
 <div class="row wrap"><span class="tag">${view==='关闭'?'已关闭':'缺口 '+remaining+' 人'}</span><span class="tag warn">待确认 ${pending.length}</span><span class="tag blue">已排班 ${due.length}</span><span class="tag good">已核时 ${completed.length}</span></div></section>
 <div class="tipbox">${icon('info')}<span class="grow">${next[0]}</span><button class="btn primary" id="proceed">${next[1]} ${icon('arrow',16)}</button></div>
 <section class="card"><div class="between pad wrap"><h2>调度明细　<span class="small muted">${records.length} 条</span></h2>
 <div class="row wrap">${!mine&&role!=='集团人事'?`<label><input id="mine" type="checkbox" ${only?'checked':''}> 仅本部门</label>`:''}
 ${mine&&(due.length+pending.length)?'<button class="btn sm danger" id="cancel">撤回调用</button>':''}
 ${here.length?'<button class="btn sm danger" id="refuse">退回调用</button>':''}
 ${mine&&due.length&&pending.length?'<button class="btn sm" id="early">核时已排班人员</button>':''}
 ${legend}</div></div><div class="table-wrap"><table style="min-width:760px"><thead><tr><th>人员 / 工号</th><th>归属部门</th><th style="width:22%">${ticks}</th><th>约定时薪</th><th>进度</th><th>净工时</th><th>说明</th></tr></thead><tbody>
 ${records.map(a=>`<tr><td><b>${esc(w(a.wid).name)}</b>　<span class="muted small">${esc(w(a.wid).code)}</span></td><td>${a.owner}</td><td>${bars(ctx,a.wid,n.date)}</td><td>${price(a.rate)}</td><td><span class="tag ${waiting(a)?'warn':scheduled(a)?'blue':done(a)?'good':''}">${a.stage}</span></td><td>${done(a)?ctx.hours(a.minutes)+' h':'—'}</td><td style="max-width:245px;overflow-wrap:anywhere">${esc(a.reason)||(scheduled(a)||done(a)?'已核实意愿':'—')}</td></tr>`).join('')||'<tr><td colspan="7" class="empty">暂无调用记录</td></tr>'}
 </tbody></table></div></section>`
 function review(mode){
  const approve=mode==='review',cancel=mode==='cancel',label=cancel?'撤回调用':approve?'确认排班':'退回调用',data=cancel?rows.filter(a=>waiting(a)||scheduled(a)):here
  const d=modal(label+' · '+role,`<div class="stack"><div class="notice">${esc(n.site)}　${n.job}　${n.date}　${n.start}–${n.end}<br>${approve?'仅共享本次时段，人员归属与约定时薪不变。':'勾选需要处理的人员，释放相应时段和名额。'}</div>
  <label><input type="checkbox" id="checkall" ${approve?'checked':''}> 全选 ${data.length} 人</label>
  <div class="fields">${data.map(a=>`<label class="card" style="padding:11px"><input type="checkbox" name="entry" value="${a.id}" ${approve?'checked':''}> <b>${esc(w(a.wid).name)}</b>　${esc(w(a.wid).code)}<div class="muted small" style="padding-left:24px">${a.owner} · ${price(a.rate)} / 小时</div></label>`).join('')}</div>
  ${approve?'<label class="warnbox"><input type="checkbox" id="consent"> 已逐一核实所选人员本人愿意支援，且不影响原班次</label>':'<label class="field">处理原因（必填）<input id="reason" maxlength="300" placeholder="如临时增加本部工作"></label>'}</div>`,
  `<button data-close class="btn">取消</button><button class="btn ${approve?'primary':'danger'}" id="submit">${label}</button>`,610)
  const entries=[...d.querySelectorAll('[name=entry]')],check=d.querySelector('#checkall')
  check.onchange=()=>entries.forEach(item=>item.checked=check.checked)
  entries.forEach(b=>b.onchange=()=>check.checked=entries.every(item=>item.checked))
  d.querySelector('#submit').onclick=()=>mutate(cancel?'cancel':'decide',{ids:entries.filter(b=>b.checked).map(b=>+b.value),approve,reason:d.querySelector('#reason')?.value||'',consent:!!d.querySelector('#consent')?.checked},label+'成功')
 }
 q('#proceed').onclick=()=>({review:()=>review('review'),switch:()=>go('shifts',id,owner),return:()=>go('shifts',id,n.dept),attend:()=>ctx.attend(id),match:()=>go('match',id),ledger:()=>go('ledger',id)})[next[2]]()
 q('#mine')?.addEventListener('change',e=>{only=e.target.checked;paint()})
 q('#cancel')?.addEventListener('click',()=>review('cancel'))
 q('#refuse')?.addEventListener('click',()=>review('refuse'))
 q('#early')?.addEventListener('click',()=>ctx.attend(id))
 q('#extra')?.addEventListener('click',()=>go('match',id))
 q('#bill')?.addEventListener('click',()=>go('ledger',id))
 q('#finish')?.addEventListener('click',()=>{if(confirm('确认关闭需求？关闭后不可再选人。'))mutate('close',{nid:id},'已关单')})
 }
 paint()
}
export function attendance(ctx,nid){
 const {s,w,n,esc,modal,mutate,money,hours}=ctx,x=n(nid),rows=all(s,x).filter(scheduled)
 if(!rows.length)return ctx.toast('本单没有待核时的人员')
 const d=modal('登记实际工时 · '+x.site,`<div class="stack">
 <div class="notice">${x.date}　${x.start}–${x.end}　${x.dept}负责核实。可提前演练收班，默认全勤，请逐人核对。迟到、早退和未到岗需填原因。</div>
 <div class="table-wrap"><table class="hoursheet"><thead><tr><th>人员</th><th>到岗</th><th>离岗</th><th>休息 / 分</th><th>未到岗</th><th>异常原因</th><th>小计</th></tr></thead><tbody>${rows.map(a=>`<tr><td><b>${esc(w(a.wid).name)}</b> <span class="muted small">${esc(w(a.wid).code)}</span></td><td data-label="到岗"><input type="time" value="${x.start}" aria-label="到岗"></td><td data-label="离岗"><input type="time" value="${x.end}" aria-label="离岗"></td><td data-label="休息分钟"><input type="number" min="0" value="0" aria-label="休息分钟"></td><td data-label="未到岗"><input type="checkbox" aria-label="未到岗"></td><td><input type="text" placeholder="正常可留空" maxlength="300" aria-label="异常原因"></td><td class="accent strong"></td></tr>`).join('')}</tbody></table></div>
 </div>`,`<div class="grow strong" id="sum"></div><button class="btn" data-close>取消</button><button class="btn primary" id="post">确认核时入账</button>`,1020)
 function calculate(){
  let amount=0,time=0
  const items=[...d.querySelectorAll('tbody tr')].map((tr,i)=>{
   const [a,b,r,o,z]=tr.querySelectorAll('input'),absent=o.checked
   for(const input of [a,b,r])input.disabled=absent
   const rest=+r.value,net=absent?0:mins(b.value)-mins(a.value)-rest
   const valid=absent||a.value>=x.start&&b.value<=x.end&&net>0&&Number.isInteger(rest)&&rest>=0&&r.value!==''
   const fee=valid?cost(rows[i].rate,net):0
   tr.lastElementChild.textContent=valid?money(fee):'请核对'
   amount+=fee;if(valid)time+=net
   return {id:rows[i].id,start:a.value,end:b.value,rest,absent,reason:z.value,valid}
  })
  d.querySelector('#sum').textContent=hours(time)+' 小时　'+money(amount)
  return items
 }
 d.querySelector('table').oninput=calculate;calculate()
 d.querySelector('#post').onclick=()=>{
  const items=calculate()
  if(items.some(x=>!x.valid))return ctx.toast('请检查实到时间及休息分钟')
  mutate('attendance',{rows:items},'已按实际工时生成对账明细')
 }
}
export function newNeed(ctx){
 const {s,call,role,modal,icon,mutate}=ctx
 const desc='明天中央厨房5点到11点需要10人按订单把菜分筐，预算15元，临招18元'
 const fields=[['site','用工地点','text'],['job','岗位'],['date','用工日期','date'],['qty','人数','number'],['start','开始时间','time'],['end','结束时间','time'],['cap','预算时薪上限（元）','number'],['market','临招参考时薪（元）','number']]
 const d=modal('发布用工需求 · '+role,`<div class="stack"><div class="entrybox"><div class="between"><b class="accent">${icon('spark')} 一句话起草</b><button class="splitbtn" id="sample">试用示例</button></div><textarea rows="2" id="desc" maxlength="300" placeholder="${desc}"></textarea><div class="between"><div id="hint" class="muted small">本地识别，发布前请核对。</div><button class="btn sm" id="parse">识别并填表</button></div></div>
 <div class="fields">${fields.map(([k,label,t])=>`<label class="field">${label}${t?`<input name="${k}" type="${t}" ${k==='date'?`value="${s.tomorrow}"`:k==='site'?'maxlength="80"':''}>`:`<select name="job"><option value="">请选择岗位</option>${s.jobs.map(j=>`<option>${j}</option>`).join('')}</select>`}</label>`).join('')}<label class="field full">现场说明（选填）<input name="note" maxlength="300" placeholder="集合点、作业要求等"></label></div></div>`,`<button class="btn" data-close>取消</button><button class="btn primary" id="publish">确认发布并选人</button>`,660)
 const q=t=>d.querySelector(t),field=k=>q('[name="'+k+'"]')
 q('#sample').onclick=()=>{q('#desc').value=desc}
 q('#parse').onclick=async()=>{
  try{
   const draft=await call('draft',{text:q('#desc').value})
   for(const [k] of fields)field(k).value=draft[k]??''
   q('#hint').textContent=draft.source+' · 请核对并补齐字段'
   q('.err').textContent=''
  }catch(e){ctx.toast(e.message)}
 }
 q('#publish').onclick=()=>{
  const payload=Object.fromEntries(fields.map(([k,,t])=>[k,t==='number'?+field(k).value:field(k).value]))
  mutate('need',{...payload,note:field('note').value},'需求已发布')
 }
}
