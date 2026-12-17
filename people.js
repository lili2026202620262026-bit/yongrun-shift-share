// 同一人可有多段可用时间，不能把“在册”或“没有排班”当作可直接借用。
const views = new WeakMap()
const occupied = new Set(['待确认', '已排班', '已核时'])
const overlaps = (a,b) => a.start < b.end && b.start < a.end
const percent = t => (+t.slice(0,2)*60 + +t.slice(3,5)) / 14.4
const rect = item => `left:${percent(item.start)}%;width:${percent(item.end)-percent(item.start)}%`
const period = item => `${item.start}–${item.end}`
const validDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d>='0001-01-01' && d<='9999-12-31'
const nextDay = (day,n) => {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate()+n)
  return d.getUTCFullYear()>=1 && d.getUTCFullYear()<=9999 ? d.toISOString().slice(0,10) : ''
}
const weekday = day => '日一二三四五六'[new Date(day+'T00:00:00Z').getUTCDay()]

function calendarIndex(s) {
  const days = new Map()
  const needs = new Map(s.needs.map(n=>[n.id,n]))
  const get = (wid,date) => {
    const k = wid + '/' + date
    if (!days.has(k)) days.set(k, {slots:[],calls:[]})
    return days.get(k)
  }
  for (const slot of s.slots) get(slot.wid,slot.date).slots.push(slot)
  for (const a of s.assignments) {
    if (!occupied.has(a.stage)) continue
    const n = needs.get(a.nid)
    if (n) get(a.wid,n.date).calls.push({...a,start:n.start,end:n.end,dept:n.dept,job:n.job,site:n.site})
  }
  for (const day of days.values()) {
    day.slots.sort((a,b)=>a.start.localeCompare(b.start))
    day.calls.sort((a,b)=>a.start.localeCompare(b.start))
  }
  return get
}

function stateOf(w, day, range) {
  if (!w.active) return {key:'inactive',label:'已停用',tone:''}
  const call = day.calls.find(a=>overlaps(a,range))
  if (call) return {key:'booked',label:call.stage,tone:call.stage==='待确认'?'warn':'blue'}
  const slots = day.slots.filter(i=>overlaps(i,range))
  if (slots.some(i=>i.kind==='自用')) return {key:'own',label:'本部自用',tone:'blue'}
  if (!w.trained) return {key:'training',label:'待培训',tone:'warn'}
  if (slots.some(i=>i.start<=range.start && i.end>=range.end)) return {key:'shared',label:'整段共享',tone:'good'}
  if (slots.length) return {key:'partial',label:'部分共享',tone:'warn'}
  return {key:'free',label:'未安排',tone:''}
}

export function render(el, ctx) {
  const {s,role,esc:e,icon,money,toast,mutate,modal,close} = ctx
  const hr = role==='集团人事'
  const index = calendarIndex(s)
  const initial = {role,date:s.tomorrow,start:'05:00',end:'11:00',dept:'',job:'',search:'',cap:'',status:'',page:0}
  const host = el.parentElement || el
  const last = views.get(host)
  const q = last?.role===role && last.today===s.today ? last : {...initial,today:s.today}
  views.set(host,q)
  const chosen = new Set()
  const find = sel => el.querySelector(sel)
  const pageSize = 10
  const workers = [...s.workers].sort((a,b)=>Number(b.dept===role)-Number(a.dept===role)||a.code.localeCompare(b.code,'zh-CN',{numeric:true}))
  async function save(op,payload,msg,filters={status:''}) {
    // 外层在写入成功后立即重建页面，保留查询时段，定位刚维护的人员。
    const before={...q}
    Object.assign(q,filters)
    const result=await mutate(op,payload,msg)
    if (!result) Object.assign(q,before)
    return result
  }
  const options = (values,value) => values.map(v=>`<option ${v===value?'selected':''}>${e(v)}</option>`).join('')
  const chip = (status) => `<span class="tag ${status.tone}">${e(status.label)}</span>`
  const legends = `<div class="pp-legend"><span>共享时段</span><span>本部自用</span><span>待确认</span><span>已排班 / 核时</span></div>`
  const identity = w => `<span class="pp-id"><span class="pp-avatar pp-dept-${s.depts.indexOf(w.dept)}">${e(w.name.slice(0,1))}</span><span><b>${e(w.name)}</b><small>${e(w.code)}</small></span></span>`
  const ruler = '<div class="pp-ruler" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>'
  function timeline(day, range) {
    const bars = [
      ...day.slots.map(i=>[i,i.kind==='共享'?'share':'self',i.kind==='共享'?'放出共享':'本部自用']),
      ...day.calls.map(i=>[i,i.stage==='待确认'?'held':'busy',i.dept+' · '+i.stage])
    ]
    const label = bars.map(([i,,text])=>period(i)+' '+text).join('，') || '全天无安排'
    return `<div class="pp-time" role="img" title="${e(label)}" aria-label="${e(label)}">
      ${range?`<i class="pp-window" style="${rect(range)}"></i>`:''}
      ${bars.map(([i,cls])=>`<i class="pp-block pp-${cls}" style="${rect(i)}"></i>`).join('')}
    </div>`
  }

  el.innerHTML = `<div class="pp stack">
    <section class="card pp-head">
      <div class="pp-action">
        <div class="pp-day"><button class="btn sm" data-day="${s.today}">今天</button><button class="btn sm" data-day="${s.tomorrow}">明天</button></div>
        <input type="date" aria-label="查看日期" value="${q.date}" data-field="date" max="9999-12-31" required>
        <div class="pp-range"><input type="time" aria-label="开始时间" value="${q.start}" data-field="start" required><span>至</span><input type="time" aria-label="结束时间" value="${q.end}" data-field="end" required></div>
        <select data-preset aria-label="快捷时段">
          <option value="">自选时段</option><option value="05:00/11:00">早班</option><option value="13:00/17:00">午后</option><option value="17:00/21:00">晚班</option>
        </select>
        <div class="pp-ops">${hr?`<button class="btn primary" data-hire>${icon('plus')}新建档案</button>`:`
          <button class="btn" data-publish="自用">${icon('calendar',16)}自用排班</button>
          <button class="btn primary" data-publish="共享">${icon('plus',17)}放出闲时</button>`}</div>
      </div>
      <div class="pp-help between wrap"><div class="small muted" data-help aria-live="polite"></div>${legends}</div>
    </section>
    <section class="card pp-board">
      <div class="pp-controls">
        <div class="pp-filters">
          <label class="pp-search">${icon('search',17)}<input type="search" placeholder="姓名或工号" value="${e(q.search)}" aria-label="搜索姓名或工号" data-field="search"></label>
          <select data-field="dept" aria-label="所属事业部"><option value="">全部事业部</option>${options(s.depts,q.dept)}</select>
          <select data-field="job" aria-label="工种"><option value="">全部工种</option>${options(s.jobs,q.job)}</select>
          <label class="pp-cap"><input type="number" value="${e(q.cap)}" min="0" step=".01" placeholder="时薪上限" data-field="cap" aria-label="时薪上限"><span>元/时</span></label>
          <button class="pp-link" data-clear>清空筛选</button>
        </div>
        <div class="pp-tabs" data-statuses></div>
      </div>
      <div data-list></div>
      <div class="pp-foot"><span class="small muted">时间轴显示全天安排，虚线标出查询时段。</span><div class="pp-paging" data-pages></div></div>
    </section>
  </div>`
  function refreshDay() {
    el.querySelectorAll('[data-day]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.day===q.date)))
    const sel=find('[data-preset]')
    sel.value=q.start+'/'+q.end
    if (sel.selectedIndex<0) sel.value=''
    for (const name of ['date','start','end']) find(`[data-field="${name}"]`).value=q[name]
    update()
  }
  const rangeValid = () => validDate(q.date) && q.start && q.end && q.start<q.end
  function updateHelp() {
    const selfOnly=workers.some(w=>chosen.has(w.id) && !w.trained)
    const help = find('[data-help]')
    if (!rangeValid()) help.innerHTML='<span class="danger">请补全日期与时段，结束须晚于开始。同一天内安排班次。</span>'
    else if (hr) help.textContent='人事统一维护工号、工种与约定时薪。点击人员可确认入职培训或启停档案。'
    else help.innerHTML = chosen.size
      ? `<strong class="accent">已选本部 ${chosen.size} 人</strong>　${q.date}　${period(q)}　<button class="pp-link" data-uncheck>取消选择</button>${selfOnly?'　含待培训人员，仅可登记本部自用。':''}`
      : `${e(role)}可勾选本部门未安排人员。仅共享选定时段，工号归属和约定时薪不变。`
    if (rangeValid() && q.date<s.today) help.insertAdjacentHTML('afterbegin','<span class="tag warn">历史日期 · 补录</span>　')
    el.querySelectorAll('[data-publish]').forEach(btn=>btn.disabled=!rangeValid() || (selfOnly && btn.dataset.publish==='共享'))
    const clear = find('[data-uncheck]')
    if (clear) clear.onclick=()=>{chosen.clear();paint()}
  }
  let filtered=[], visible=[], rows=[]
  function update() {
    chosen.clear()
    const valid = rangeValid()
    const query = q.search.trim().toLowerCase()
    rows = workers.filter(w=>
      (!q.dept || q.dept===w.dept) && (!q.job || w.skills.includes(q.job)) &&
      (q.cap==='' || w.rate<=+q.cap) &&
      (!query || [w.code,w.name].some(x=>x.toLowerCase().includes(query)))
    ).map(w=>{
      const day=index(w.id,q.date)
      const status=stateOf(w,day,q)
      const pickable=valid && !hr && w.dept===role && w.active &&
        !day.slots.some(i=>overlaps(i,q)) && !day.calls.some(i=>overlaps(i,q))
      return {w,day,status,pickable}
    })
    const tabs=[['','全部'],['shared',q.date<s.today?'曾共享':'可共享'],['free','未安排'],['own','本部自用'],['booked','跨部调用'],['partial','部分共享'],['training','待培训'],['inactive','已停用']]
    const included = (r,key)=>key==='training' ? r.w.active && !r.w.trained : !key || key===r.status.key
    const count = key=>rows.filter(r=>included(r,key)).length
    find('[data-statuses]').innerHTML = valid?tabs.map(([key,label])=>{
      const n=count(key)
      if (!n && ['inactive','partial'].includes(key) && key!==q.status) return ''
      return `<button data-status="${key}" aria-pressed="${key===q.status}">${label}<b>${n}</b></button>`
    }).join(''):''
    filtered = valid?rows.filter(r=>included(r,q.status)):[]
    q.page=Math.min(q.page,Math.max(Math.ceil(filtered.length/pageSize)-1,0))
    paint()
  }

  function paint() {
    updateHelp()
    const first=q.page*pageSize
    visible=filtered.slice(first,first+pageSize)
    const available=visible.filter(r=>r.pickable)
    const n=available.filter(({w})=>chosen.has(w.id)).length
    const list=find('[data-list]')
    const check = !hr ? `<input type="checkbox" aria-label="选择本页可安排人员" data-all ${!available.length?'disabled':''} ${n && n===available.length?'checked':''}>` : ''
    list.innerHTML = !visible.length ? `<div class="empty">${rangeValid()?'没有符合筛选条件的人员':'请先选择有效时段'}</div>`
      : `<table class="pp-table">
        <thead><tr><th><div class="pp-first">${check}人员 / 工号</div></th><th>归属 / 工种</th><th>约定时薪</th><th>时段状态</th><th>${ruler}</th><th>日程</th></tr></thead>
        <tbody>${visible.map(({w,day,status,pickable})=>{
          const on=chosen.has(w.id)
          return `<tr class="${on?'pp-selected':''}">
            <td><div class="pp-first">${hr?'':`<input type="checkbox" aria-label="选择 ${e(w.name)} ${e(w.code)}" data-pick="${w.id}" ${on?'checked':''} ${pickable?'':'disabled'} title="${pickable?w.trained?'勾选后批量安排时段':'待培训，仅本部自用':w.dept!==role?'仅可安排本部人员':!w.active?'已停用':'所选时段已有安排'}">`}
              <button class="pp-person" data-open="${w.id}">${identity(w)}</button></div></td>
            <td><div>${e(w.dept)}</div><span class="muted small">${e(w.skills.join(' · '))}</span></td>
            <td><strong class="num">${e(money(w.rate))}</strong><small class="pp-unit"> / 时</small></td>
            <td>${chip(status)}</td>
            <td>${ruler}${timeline(day,q)}</td>
            <td><button class="pp-link" data-open="${w.id}" aria-label="查看 ${e(w.name)} 日历">${hr && w.active && !w.trained?'培训':'日历'} ${icon('chevron',14)}</button></td>
          </tr>`
        }).join('')}</tbody>
      </table>`
    const all=find('[data-all]')
    if (all) all.indeterminate=n>0 && n<available.length
    const prev=q.page===0, next=first+visible.length>=filtered.length
    find('[data-pages]').innerHTML = filtered.length ? `<span>共 ${filtered.length} 人</span><button class="btn sm" aria-label="上一页" data-step="-1" ${prev?'disabled':''}>${icon('chevron',15)}</button><b>${q.page+1} / ${Math.ceil(filtered.length/pageSize)}</b><button class="btn sm" aria-label="下一页" data-step="1" ${next?'disabled':''}>${icon('chevron',15)}</button>` : ''
  }

  function changeRange() {
    q.page=0
    q.status=''
    refreshDay()
  }
  find('.pp').addEventListener('click',event=>{
    const btn=event.target.closest('button')
    if (!btn || btn.disabled) return
    const d=btn.dataset
    if ('day' in d) {q.date=d.day;changeRange()}
    if ('status' in d) {q.page=0;q.status=d.status;update()}
    if ('step' in d) {q.page+=Number(d.step);paint();find('.pp-controls').scrollIntoView({block:'nearest'})}
    if ('open' in d) openCalendar(workers.find(w=>w.id===+d.open), q.date || s.today)
    if ('hire' in d) hire()
    if ('publish' in d) publish(d.publish)
    if ('clear' in d) {
      for (const f of ['search','dept','job','cap']) find(`[data-field="${f}"]`).value=q[f]=''
      q.status='';q.page=0;update()
    }
  })
  find('.pp').addEventListener('change',event=>{
    const input=event.target, d=input.dataset
    if ('all' in d || 'pick' in d) {
      const picks='all' in d ? visible.filter(i=>i.pickable).map(i=>i.w.id):[+d.pick]
      for (const id of picks) input.checked?chosen.add(id):chosen.delete(id)
      paint()
    }
    if ('preset' in d && input.value) {
      const [start,end]=input.value.split('/')
      Object.assign(q,{start,end});changeRange()
    }
    if (['start','end','date'].includes(d.field)) {q[d.field]=input.value;changeRange()}
    if (['job','dept'].includes(d.field)) {q[d.field]=input.value;q.page=0;update()}
  })
  for (const key of ['search','cap']) find(`[data-field="${key}"]`).oninput=event=>{
    q[key]=event.target.value;q.page=0;update()
  }
  refreshDay()

  function action(text, danger=false) {
    return `<button class="btn" data-close>取消</button><button class="btn ${danger?'danger':'primary'}" data-save>${text}</button>`
  }
  function submit(dialog, callback) {
    const btn=dialog.querySelector('[data-save]')
    btn.onclick=async()=>{
      if (btn.disabled) return
      btn.disabled=true
      try { await callback() } finally { btn.disabled=false }
    }
  }

  function publish(kind) {
    if (hr || !rangeValid()) return
    const shared=kind==='共享'
    const pre=chosen.size>0
    const pool=filtered.filter(({w,pickable})=>pickable && (!shared || w.trained) && (!pre || chosen.has(w.id))).map(r=>r.w)
    if (!pool.length) return toast('当前筛选下没有可安排的本部人员，请调整筛选或时段')
    const title=shared?'放出闲时':'自用排班'
    const dialog=modal(title,`
      <div class="pp-form stack">
        <div><b>${e(role)}　${q.date} 周${weekday(q.date)}${q.date<s.today?' · 历史补录':''}</b><div class="pp-clock">${period(q)}</div></div>
        <div class="notice">${shared?'其他事业部可以申请这段时间。收到申请后，由本部核实本人意愿并确认。':'此时段留作本部门用工，其他事业部不可调用。'}</div>
        <div class="between"><strong>选择本部人员</strong><label class="pp-tick"><input type="checkbox" data-all>全选</label></div>
        <div class="pp-pool">${pool.map(w=>`<label><input class="pp-box" type="checkbox" value="${w.id}" ${pre?'checked':''}>${identity(w)}
          <span class="muted small grow">${e(w.skills.join(' · '))}</span><strong class="num">${e(money(w.rate))}/时</strong></label>`).join('')}</div>
        <small class="muted">仅列出本次${pre?'所选':'筛选下'}${shared?'已培训、':''}该时段无安排的本部人员。</small>
      </div>`,action(title))
    const all=dialog.querySelector('[data-all]'), boxes=[...dialog.querySelectorAll('.pp-box')], confirm=dialog.querySelector('[data-save]')
    const selected=()=>boxes.filter(b=>b.checked).map(b=>+b.value)
    function sync() {
      const count=selected().length
      all.checked=count===boxes.length
      all.indeterminate=!!count && count!==boxes.length
      confirm.textContent=`${title}（${count} 人）`
      confirm.disabled=!count
    }
    all.onchange=()=>{boxes.forEach(b=>b.checked=all.checked);sync()}
    boxes.forEach(b=>b.onchange=sync)
    sync()
    submit(dialog,async()=>{
      const wids=selected()
      if (!wids.length) return
      const {date,start,end}=q
      if (await save('slot',{wids,date,start,end,kind},`${wids.length} 人已${shared?'放出共享时段':'安排本部班次'}`,{status:shared?'shared':'own',page:0})) chosen.clear()
    })
  }

  function openCalendar(w,date) {
    const own=role===w.dept
    const dialog=modal('个人日历',`
      <div class="pp-form stack">
        <div class="between wrap">${identity(w)} <span class="tag ${!w.active?'':w.trained?'good':'warn'}">${!w.active?'已停用':w.trained?'已培训':'待培训'}</span></div>
        <div class="pp-facts"><span>${e(w.dept)}</span><span>${e(w.skills.join(' · '))}</span><b class="num">${e(money(w.rate))} / 时</b></div>
        <div class="pp-weekbar">
          <button class="btn sm" data-week="-7" aria-label="上一周">${icon('chevron',16)}</button>
          <input type="date" aria-label="日历日期" value="${date}" max="9999-12-31" required>
          <button class="btn sm" data-week="7" aria-label="下一周">${icon('chevron',16)}</button>
          <button class="pp-link" data-today>回到今天</button>
        </div>
        <div data-weekdays class="pp-week"></div>
        <div data-plan></div>
      </div>`,
      (hr ? `<button class="btn ${w.active?'danger':''}" data-toggle>${w.active?'停用':'启用'}档案</button>
        ${w.active && !w.trained?'<button class="btn primary" data-train>确认培训</button>':''}`:'')+'<button class="btn" data-close>关闭</button>',620)
    const dateInput=dialog.querySelector('input[type=date]')
    const week=dialog.querySelector('[data-weekdays]')
    const plan=dialog.querySelector('[data-plan]')
    function show(d) {
      if (!validDate(d)) {dateInput.value=date;return}
      date=d
      dateInput.value=d
      const monday=nextDay(d,-(new Date(d+'T00:00:00Z').getUTCDay()+6)%7)
      week.innerHTML=Array.from({length:7},(_,k)=>{
        const cur=nextDay(monday,k)
        if (!cur) return '<span></span>'
        const {slots,calls}=index(w.id,cur)
        const mark=calls.length?calls[0].stage==='待确认'?'pp-held':'pp-busy':slots.length?slots[0].kind==='共享'?'pp-share':'pp-self':''
        return `<button data-date="${cur}" aria-pressed="${cur===d}">周${weekday(cur)}<b>${cur.slice(-2)}</b><i class="${mark}"></i></button>`
      }).join('')
      const day=index(w.id,d)
      const agenda = day.slots.map(i=>{
        const used=day.calls.some(a=>overlaps(i,a))
        const action=own && !used?`<button class="pp-link" data-remove="${i.id}">${i.kind==='共享'?'撤回共享':'撤下班次'}</button>`:''
        return `<div class="pp-appointment"><span class="tag ${i.kind==='共享'?'good':'blue'}">${i.kind==='共享'?'共享时段':'本部自用'}</span>
          <strong class="num">${period(i)}</strong><span class="muted small grow">${used?'已有关联调用':''}</span>${action}</div>`
      }).join('')
      const trips=day.calls.map(a=>`<div class="pp-trip">
        <div class="pp-appointment"><span class="tag ${a.stage==='待确认'?'warn':'blue'}">${e(a.stage)}</span><strong class="num">${period(a)}</strong> ${e(a.dept)}</div>
        <div class="muted small">${e(a.site)} · ${e(a.job)}${a.stage==='已核时'?` · 实计 ${ctx.hours(a.minutes)} 小时`:''}</div></div>`).join('')
      const training=w.active && !w.trained?'<div class="notice">入职培训尚未确认。即使已登记共享时段，也不会被推荐给其他部门。</div>':''
      plan.innerHTML=`<div class="pp-scale">${ruler}${timeline(day)}${legends}</div>${training}${agenda}${trips}${agenda||trips?'':'<div class="empty">当天暂无安排</div>'}`
      plan.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{
        const slot=day.slots.find(i=>i.id===+b.dataset.remove)
        close()
        const confirm=modal(b.textContent,`<p>${e(w.name)} · ${e(w.code)}</p><b>${d}　${period(slot)}</b>
          <p>${slot.kind==='共享'?'撤回后，其他事业部无法再申请这个时段。':'撤下后，这个时段将恢复为本部未安排，未自动共享。'}</p>`,action('确认撤下',true),460)
        submit(confirm,()=>save('unslot',{id:slot.id},'已撤下该时段',{status:'',date:d,page:0,search:w.code}))
      })
    }
    dateInput.onchange=()=>show(dateInput.value || date)
    dialog.querySelectorAll('[data-week]').forEach(b=>b.onclick=()=>show(nextDay(date,+b.dataset.week)))
    dialog.querySelector('[data-today]').onclick=()=>show(s.today)
    week.onclick=ev=>{const btn=ev.target.closest('[data-date]');if(btn) show(btn.dataset.date)}
    show(date)
    if (hr) {
      const train=dialog.querySelector('[data-train]')
      if (train) train.onclick=()=>{
        close()
        const d=modal('确认入职培训',`<p>请核实 ${e(w.name)}（${e(w.code)}）已经完成 ${e(w.skills.join('、'))} 岗前培训。</p><div class="notice">确认后，所属事业部可以为该人员安排时段。</div>`,action('已核实培训完成'),460)
        submit(d,()=>save('train',{wid:w.id},'已确认培训完成',{status:'',search:w.code,page:0}))
      }
      dialog.querySelector('[data-toggle]').onclick=()=>{
        const verb=w.active?'停用':'启用'
        close()
        const d=modal(verb+'档案',`<p>${verb} ${e(w.name)}（${e(w.code)}）的人员档案？</p><p class="muted">${w.active?'历史记录保留。请先处理未结调用和未结束的共享或自用时段。':'保留原归属、工种、约定时薪及培训记录。'}</p>`,action('确认'+verb,w.active),460)
        submit(d,()=>save('active',{wid:w.id,active:!w.active},'档案已'+verb,{status:'',search:w.code,page:0}))
      }
    }
  }

  function hire() {
    if (!hr) return
    const d=modal('新建人员档案',`<form class="pp-form stack">
      <div class="notice">仅使用虚拟资料。集团统一工号，同一人跨部门支援时沿用原档案。</div>
      <div class="fields">
        <label class="field">集团工号<input required name="code" maxlength="24" placeholder="如 YG105" autocomplete="off"></label>
        <label class="field">姓名<input required name="name" placeholder="请输入模拟姓名" maxlength="30" autocomplete="off"></label>
        <label class="field">所属事业部<select name="dept">${options(s.depts,q.dept)}</select></label>
        <label class="field">约定时薪（元/时）<input required type="number" min="0.01" step="0.01" name="rate" placeholder="如 15"></label>
      </div>
      <div class="pp-dup small" data-dup role="status" hidden></div>
      <div><b>可任工种</b> <span class="muted small">至少一项</span>
        <div class="pp-skills">${s.jobs.map(j=>`<label class="pp-tick"><input type="checkbox" name="skill" value="${e(j)}">${e(j)}</label>`).join('')}</div>
      </div>
      <label class="pp-tick"><input type="checkbox" name="trained">已核实完成全部所选工种的入职培训</label>
    </form>`,action('保存档案'))
    const form=d.querySelector('.pp-form')
    const dup=form.querySelector('[data-dup]')
    const warn=()=>{
      const {code,name}=form.elements
      const id=code.value.trim().toUpperCase()
      const prior=s.workers.find(w=>w.code.toUpperCase()===id)
      const similar=s.workers.find(w=>w.name===name.value.trim())
      dup.textContent=prior?`工号已归属 ${prior.dept} · ${prior.name}，请沿用已有档案。`:similar?`已有同名人员 ${similar.dept} · ${similar.code}，请核对是否为同一人。`:''
      dup.hidden=!prior && !similar
      d.querySelector('[data-save]').disabled=!!prior
    }
    form.oninput=warn
    form.onsubmit=evt=>{evt.preventDefault();d.querySelector('[data-save]').click()}
    submit(d,async()=>{
      if (!form.reportValidity()) return
      const data=new FormData(form), code=data.get('code').trim().toUpperCase(), name=data.get('name').trim()
      if (!/^[A-Z0-9_-]{1,24}$/.test(code)) return toast('工号限 1 至 24 位字母、数字、短横线或下划线')
      if (!name) return toast('请填写模拟姓名')
      const skills=data.getAll('skill')
      if (!skills.length) return toast('请至少选择一项工种')
      await save('worker',{code,name,dept:data.get('dept'),rate:Number(data.get('rate')),skills,trained:data.has('trained')},'人员档案已保存',
        {status:'',job:'',cap:'',dept:'',search:code,page:0})
    })
  }
}
