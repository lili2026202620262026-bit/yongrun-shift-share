// 综合岗与钟点工分账。所有显示与导出均取自同一份、按部门过滤的快照。
let lastRole = '', days = 7, personId = 0, status = '', shown = 8;
const human = m => !m ? '0分' : (m >= 60 ? Math.floor(m/60) + '小时' : '') + (m%60 ? m%60+'分' : '');
const mins = value => /^(\d{2}):(\d{2})$/.test(value) ? Number(value.slice(0,2))*60 + Number(value.slice(3)) : NaN;
const stamp = t => t.slice(0,16);
const range = r => r.day + '　' + r.start + '–' + r.end;

export async function render(el, ctx) {
  if (lastRole !== ctx.role) {
    lastRole = ctx.role; days = 7; personId = 0; status = ''; shown = 8;
  }
  const root = document.createElement('div');
  root.className = 'bal-root stack';
  root.innerHTML = '<div class="muted">正在核对综合工时…</div>';
  el.replaceChildren(root);
  try {
    const data = await ctx.call('b_state', {days});
    if (!el.contains(root) || !root.isConnected) return;
    paint(root, ctx, data);
  } catch (error) {
    if (!el.contains(root) || !root.isConnected) return;
    root.innerHTML = '<div class="notice">工时台账读取失败　<button class="btn sm">重新加载</button></div>';
    root.querySelector('button').onclick = () => render(el, ctx);
    ctx.toast(error.message);
  }
}

function paint(root, ctx, data) {
  const {esc, icon, role} = ctx;
  const {people,rows,days:period,limit} = data;
  const hr = role === '集团人事';
  const byId = new Map(people.map(p=>[p.id,p]));
  if (!byId.has(personId)) personId = 0;
  const filtered = rows.filter(r=>(!personId || r.pid === personId) && (!status || r.status === status));
  const pending = rows.filter(r=>r.status === '待复核').length;
  const alerts = people.filter(p=>p.alert).length;
  const total = field => people.reduce((count,p)=>count+p[field],0);
  const card = (label,value,hint) => `<div class="kpi"><label>${label}</label><strong class="num">${value}</strong><small>${hint}</small></div>`;
  root.innerHTML = `
    <div class="between wrap">
      <div class="bal-options" aria-label="预警周期">
        ${[7,14,28].map(d=>`<button data-days="${d}" aria-pressed="${d===period}">近${d}天</button>`).join('')}
      </div>
      <div class="row wrap bal-actions">
        <button class="btn" data-out>${icon('export',16)} 导出台账</button>
        ${hr ? `<button class="btn primary" data-pending ${pending?'':'disabled'}>${icon('list',16)} 待复核 ${pending} 笔</button>` : `<button class="btn" data-kind="调休">${icon('calendar',16)} 申请调休</button>
          <button class="btn primary" data-kind="加班">${icon('plus',16)} 登记加班</button>`}
      </div>
    </div>
    <div class="kpis">
      ${card('近'+period+'天加班',human(total('period')),people.length+' 名综合工时人员 · 已通过')}
      ${card('周期预警',alerts+' 人','个人加班达到 '+human(limit))}
      ${card('可用调休合计',human(total('available')),'已扣除待审预留 '+human(total('reserved')))}
      ${card('待复核',pending+' 笔',hr?'人事复核后入账':'等待集团人事确认')}
    </div>
    <div class="bal-grid">
      <section class="card bal-panel">
        <div class="bal-head">
          <div class="between wrap"><h2>个人工时账户</h2><span class="small muted">${data.start.slice(5)} 至 ${data.today.slice(5)}</span></div>
          <p>周期内已批加班达到 ${human(limit)} 时提醒，调休不冲减。内控示例，仅供排班参考。可用时长已扣除已批调休和待审预留。</p>
        </div>
        <div class="bal-person-list">
          ${people.map(p=>`<button class="bal-person" data-person="${p.id}" aria-pressed="${personId===p.id}">
            <span class="between wrap">
              <span class="bal-person-name"><b>${esc(p.name)}</b><span class="muted small">${esc(hr?p.dept+' · ':'')}${esc(p.job)}</span></span>
              <span class="bal-person-name">${p.alert?'<span class="tag warn">建议调休</span>':''}<span class="small muted">明细</span> ${icon('chevron',14)}</span>
            </span>
            <span class="between bal-measures">
              <span>周期加班 <b class="num">${human(p.period)}</b></span>
              <span>可用调休 <b class="num accent">${human(p.available)}</b></span>
            </span>
            <span class="bal-track"><i class="${p.alert?'bal-warning':''}" style="width:${Math.min(100,p.period*100/limit)}%"></i></span>
            <span class="small muted">累计 ${human(p.overtime)}　已批调休 ${human(p.used)}　预留 ${human(p.reserved)}</span>
          </button>`).join('') || '<div class="empty">暂无综合岗人员</div>'}
        </div>
      </section>
      <section class="card bal-panel" data-history>
        <div class="bal-head">
          <div class="between wrap"><h2>申请与复核</h2><span class="muted small">全部日期 · ${filtered.length} 笔</span></div>
          <div class="bal-selects">
            <select aria-label="筛选人员" data-filter>
              <option value="0">全部人员</option>
              ${people.map(p=>`<option value="${p.id}" ${p.id===personId?'selected':''}>${esc(p.name)} · ${esc(hr?p.dept:p.job)}</option>`).join('')}
            </select>
            <select aria-label="筛选进度" data-status>
              ${['','待复核','已通过','已退回','已撤回'].map(s=>`<option value="${s}" ${s===status?'selected':''}>${s||'全部状态'}</option>`).join('')}
            </select>
          </div>
        </div>
        ${filtered.slice(0,shown).map(r=>{
          const p = byId.get(r.pid);
          const wait = r.status==='待复核';
          return `<article class="bal-entry">
            <div class="between wrap">
              <div class="bal-person-name"><b>${esc(p.name)}</b><span class="tag ${r.kind==='加班'?'blue':'good'}">${r.kind}</span>
                <b class="num">${human(r.minutes)}</b></div>
              <span class="tag ${wait?'warn':r.status==='已退回'?'bad':''}">${r.status}</span>
            </div>
            <div class="num">${range(r)}</div>
            <div class="bal-note">${esc(r.reason)}</div>
            <div class="between wrap">
              <div class="muted small">
                <div>${esc(r.author)} · ${stamp(r.filed)} 提交</div>
                ${wait? '' : `<div>${esc(r.reviewer)} · ${stamp(r.reviewed)} ${r.status} ${esc(r.comment || '')}</div>`}
              </div>
              ${wait?`<button class="btn sm ${hr?'primary':''}" data-open="${r.id}">${hr?'复核':'撤回'}</button>`:''}
            </div>
          </article>`;
        }).join('') || '<div class="empty">没有符合条件的申请</div>'}
        ${filtered.length > shown ? `<div class="bal-more"><button class="btn sm" data-more>查看更多记录 ${icon('down',15)}</button></div>` : ''}
      </section>
    </div>`;
  const redraw = () => {shown = 8; paint(root,ctx,data);};
  const pendingButton = root.querySelector('[data-pending]');
  if (pendingButton) pendingButton.onclick=()=>{
    personId = 0; status = '待复核'; redraw();
    root.querySelector('[data-history]').scrollIntoView({block:'start'});
  };
  root.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{
    days = Number(b.dataset.days);
    if (days!==period) render(root.parentElement,ctx);
  });
  root.querySelectorAll('[data-person]').forEach(b=>b.onclick=()=>{
    personId = Number(b.dataset.person); status = ''; redraw();
    if (matchMedia('(max-width: 1000px)').matches) root.querySelector('[data-history]').scrollIntoView({block:'start'});
  });
  root.querySelector('[data-filter]').onchange = event=>{personId = Number(event.target.value); redraw();};
  root.querySelector('[data-status]').onchange = event=>{status = event.target.value; redraw();};
  root.querySelector('[data-out]').onclick = () => download(ctx,data,byId);
  root.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>{
    const r = rows.find(item=>item.id===Number(b.dataset.open));
    review(ctx,data,r,byId.get(r.pid),hr);
  });
  root.querySelectorAll('[data-kind]').forEach(b=>b.onclick=()=>entry(ctx,data,b.dataset.kind));
  const next = root.querySelector('[data-more]');
  if (next) next.onclick=()=>{shown+=8;paint(root,ctx,data);};
}

function entry(ctx,data,kind) {
  const leave = kind==='调休';
  const {people,today,tomorrow} = data;
  if (!people.length) return ctx.toast('当前部门暂无综合岗人员');
  const dlg = ctx.modal(leave?'申请调休':'登记加班', `
    <form class="fields bal-form" id="bal-entry">
      <label class="field full">综合工时人员
        <select name="id" required>${people.map(p=>`<option value="${p.id}" ${p.id===personId?'selected':''}>${ctx.esc(p.name)} · ${ctx.esc(p.job)} · ${ctx.esc(p.code)}</option>`).join('')}</select>
      </label>
      <label class="field full">${kind}日期<input type="date" name="day" required value="${leave?tomorrow:today}" ${leave?'':'max="'+today+'"'}></label>
      <label class="field">开始时间<input type="time" name="start" required value="${leave?'09:00':'17:30'}"></label>
      <label class="field">结束时间<input type="time" name="end" required value="${leave?'10:00':'18:00'}"></label>
      <label class="field full">${kind}原因<textarea name="reason" maxlength="120" required rows="2" placeholder="${leave?'如，错峰补休':'如，高峰加开配送路线'}"></textarea></label>
      <div class="field full notice" data-preview aria-live="polite"></div>
    </form>`,
    `<button class="btn" data-close>取消</button><button class="btn primary" type="submit" form="bal-entry">提交复核</button>`);
  const form = dlg.querySelector('#bal-entry');
  const action = dlg.querySelector('[form="bal-entry"]');
  const current = () => Object.fromEntries(new FormData(form));
  const preview = () => {
    const v = current(), p = people.find(person=>person.id===Number(v.id));
    const delta = mins(v.end)-mins(v.start);
    const conflict = data.rows.some(r=>r.pid===p.id && r.day===v.day && ['待复核','已通过'].includes(r.status) && r.start<v.end && r.end>v.start);
    let error = '';
    if (!v.day || !(delta>0)) error = '仅支持同日时段，请确认起止时间。';
    else if (conflict) error = '与待复核或已通过的时段重叠，请更换时间。';
    else if (!leave && v.day>today) error = '只能登记今天及以前的加班。';
    else if (leave && delta>p.available) error = '余额不足，可用 '+human(p.available)+'。';
    const msg = dlg.querySelector('[data-preview]');
    msg.classList.toggle('danger',!!error);
    msg.textContent = error || (leave?
      `本次调休 ${human(delta)}，可用 ${human(p.available)}。提交后预留，剩余 ${human(p.available-delta)}。退回或撤回将释放预留。` :
      `本次加班 ${human(delta)}，人事复核通过后可用调休将增加至 ${human(p.available+delta)}。`);
    action.disabled = Boolean(error);
  };
  form.oninput = preview;
  preview();
  form.onsubmit = async event => {
    event.preventDefault();
    if (action.disabled) return;
    const v = current();
    if (!v.reason.trim()) return ctx.toast('请填写原因');
    action.disabled = true;
    const previous = [personId,status];
    personId = Number(v.id); status = '';
    const ok = await ctx.mutate('b_submit',{...v,id:personId,kind},kind+'已提交，等待集团人事复核');
    if (!ok) { [personId,status] = previous; preview(); }
  };
}

function review(ctx,data,r,p,hr) {
  const leave = r.kind==='调休', plus = p.period+(r.day>=data.start && r.day<=data.today ? r.minutes : 0);
  const impact = !hr ? (leave?'撤回后将释放 '+human(r.minutes)+' 预留。':'撤回后该记录不会计入工时。') :
    leave ? `本次已预留 ${human(r.minutes)}，通过后可用余额仍为 ${human(p.available)}，退回将释放预留。` :
    `通过后可用调休 ${human(p.available+r.minutes)}，近${data.days}天已批加班 ${human(plus)}。${plus>=data.limit?'已达到提醒值，建议关注排班。':''}`;
  const dlg = ctx.modal((hr?'复核':'撤回')+r.kind+'申请', `
    <div class="stack bal-form">
      <div><b>${ctx.esc(p.name)} · ${r.kind} ${human(r.minutes)}</b><div class="small muted">${ctx.esc(p.dept)} · ${ctx.esc(p.job)} · ${range(r)}</div></div>
      <div class="bal-note">${ctx.esc(r.reason)}</div>
      <div class="notice">${impact}</div>
      ${hr?'<label class="field">复核意见<textarea rows="2" maxlength="120" placeholder="退回时请说明原因"></textarea></label>':''}
    </div>`,
    `<button class="btn" data-close>取消</button>${hr?'<button class="btn danger" data-decision="no">退回</button>':''}<button class="btn primary" data-decision="yes">${hr?'通过':'确认撤回'}</button>`);
  const actions = dlg.querySelectorAll('[data-decision]');
  actions.forEach(b=>b.onclick=async()=>{
    const approve = b.dataset.decision==='yes', comment = dlg.querySelector('textarea')?.value.trim() || '';
    if (!approve && !comment) return ctx.toast('请填写退回原因');
    actions.forEach(a=>a.disabled=true);
    const ok = await ctx.mutate(hr?'b_review':'b_cancel',hr ? {id:r.id,approve,comment} : {id:r.id},
      hr ? (approve?'复核通过，已入账':'已退回申请') : '已撤回申请');
    if (!ok) actions.forEach(a=>a.disabled=false);
  });
}

function download(ctx,data,byId) {
  const {today,start,days,people,rows,limit} = data;
  ctx.csv(`综合工时-${ctx.role}-${today}.csv`,[
    ['综合工时账户','周期起日',start,'周期止日',today,'内控提醒值（分钟）',limit],
    ['工号','姓名','部门','岗位','累计加班（分）','已批调休含预约（分）','待审预留（分）','可用（分）',`近${days}天加班（分）`,'达到提醒值'],
    ...people.map(p=>[p.code,p.name,p.dept,p.job,p.overtime,p.used,p.reserved,p.available,p.period,p.alert?'是':'否']),
    [],['申请记录 · 全部日期'],
    ['编号','工号','姓名','类别','日期','开始','结束','分钟','原因','提交部门','提交时间','状态','处理方','处理时间','意见'],
    ...rows.map(r=>[r.id,byId.get(r.pid).code,byId.get(r.pid).name,r.kind,r.day,r.start,r.end,r.minutes,r.reason,r.author,r.filed,r.status,r.reviewer||'',r.reviewed||'',r.comment||''])
  ]);
}
