// 已排班的预估与已核时的实绩分列。金额先按人、按班四舍五入至分，再求和。
const toMinutes = time => Number(time.slice(0,2)) * 60 + Number(time.slice(3));
const cents = yuan => Math.round(yuan * 100);
const charge = (yuan, minutes) => Math.floor((cents(yuan) * minutes + 30) / 60);
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const fixed = value => (value / 100).toFixed(2);
const stages = ['已排班', '已核时', '未到岗'];

function ledgerRows(s, needs) {
  const people = new Map(s.workers.map(w => [w.id, w]));
  return s.assignments.filter(a => stages.includes(a.stage)).map(a => {
    const n = needs.get(a.nid);
    const w = people.get(a.wid);
    const billed = a.stage === '已核时';
    const waiting = a.stage === '已排班';
    const planned = toMinutes(n.end) - toMinutes(n.start);
    const amount = billed ? cents(a.cost) : 0;
    const reference = billed ? charge(n.market, a.minutes) : 0;
    return {a,n,w,billed,waiting,planned,amount,reference,
      delta:reference-amount,minutes:a.minutes,estimate:waiting?charge(a.rate,planned):0};
  }).sort((x,y) => y.n.date.localeCompare(x.n.date) || y.n.id-x.n.id ||
    Number(Boolean(y.a.reason))-Number(Boolean(x.a.reason)) ||
    stages.indexOf(x.a.stage)-stages.indexOf(y.a.stage) || x.w.code.localeCompare(y.w.code));
}

function download(ctx, rows, nid) {
  const headers = ['日期','需求号','调配记录号','用人部门（费用归属）','原部门','地点','工种','工号','称谓',
    '状态','计划开始','计划结束','约定时薪（元）','待核预估（元）','实到开始','实到结束','休息（分）',
    '实核净分钟','实核费用（元）','临招参考时薪（元）','同工时临招参考（元）','参考差额（元）','说明','更新时间'];
  const body = rows.map(({a,n,w,billed,waiting,estimate,amount,reference,delta}) =>
    [n.date,n.id,a.id,n.dept,a.owner,n.site,n.job,w.code,w.name,a.stage,n.start,n.end,a.rate.toFixed(2),
      waiting?fixed(estimate):'',a.actual_start,a.actual_end,billed?a.rest:'',waiting?'':a.minutes,
      waiting?'':fixed(amount),n.market.toFixed(2),billed?fixed(reference):'',billed?fixed(delta):'',a.reason,a.at]);
  ctx.csv(`钟点工费用_${ctx.role}_${nid?'需求'+nid:'汇总'}_${ctx.s.today}.csv`,[headers,...body]);
}

export function render(el, ctx) {
  const {s,role,focus,esc,icon,money,hours} = ctx;
  const hr = role === '集团人事';
  const needs = new Map(s.needs.map(n => [n.id,n]));
  const all = ledgerRows(s, needs);
  const old = el.querySelector('.ld-root')?.filters;
  const filters = old && old.role===role && old.focus===focus ? old : {
    role,focus,nid:focus || 0,stage:'',date:'',dept:'',
    out:!hr && !!focus && needs.get(focus)?.dept!==role,limit:12
  };
  const root = document.createElement('div');
  root.className = 'stack ld-root';
  root.filters = filters;
  el.replaceChildren(root);

  const card = (label, value, hint, klass='') =>
    `<div class="kpi ${klass}"><label>${label}</label><strong class="num">${value}</strong><small>${hint}</small></div>`;
  const moneyCents = value => money(value/100);
  const option = (id,label,current) => `<option value="${esc(id)}"${id===current?' selected':''}>${esc(label)}</option>`;
  const label = n => `#${n.id} · ${n.site} ${n.job} · ${n.date}`;
  const active = name => filters.out === (name==='out');
  const canAttend = n => !hr && role===n.dept;

  function paint() {
    const scope = all.filter(({n,a}) => hr ? (!filters.dept || n.dept===filters.dept)
      : filters.out ? a.owner===role : n.dept===role);
    const visibleIds = new Set(scope.map(r => r.n.id));
    const choices = s.needs.filter(n => visibleIds.has(n.id) || (filters.nid===n.id &&
      (hr ? (!filters.dept || filters.dept===n.dept) : !filters.out && role===n.dept)));
    if (!choices.some(n=>n.id===filters.nid)) filters.nid = 0;
    const dates = [...new Set(scope.map(r=>r.n.date))];
    if (!dates.includes(filters.date)) filters.date = '';
    const rows = scope.filter(({n,a}) => (!filters.nid || n.id===filters.nid)
      && (!filters.date || n.date===filters.date) && (!filters.stage || a.stage===filters.stage));
    const pending = rows.filter(r=>r.waiting);
    const groups = [...new Set(pending.map(r=>r.n))];
    const paid = rows.filter(r=>r.billed);
    const absent = rows.length - pending.length - paid.length;
    const delta = sum(paid,'delta');
    const sides = hr || filters.out ? '用人部门' : '原部门';
    const split = s.depts.map(dept => {
      const part = paid.filter(({n,a}) => (hr || filters.out?n.dept:a.owner)===dept);
      return part.length ? `<span>${esc(dept)} <b class="num">${hours(sum(part,'minutes'))} 小时 · ${moneyCents(sum(part,'amount'))}</b></span>` : '';
    }).join('');

    root.innerHTML = `
      <div class="between wrap ld-tools">
        ${hr ? `<label class="ld-dept"><span>费用归属</span><select data-filter="dept">
          ${option('','全部事业部',filters.dept)}${s.depts.map(d=>option(d,d,filters.dept)).join('')}
        </select></label>` : `<div class="ld-switch">
          <button data-view="in" aria-pressed="${active('in')}">本部用工</button>
          <button data-view="out" aria-pressed="${active('out')}">本部借出</button>
        </div>`}
        <button class="btn" data-export ${rows.length?'':'disabled'}>${icon('export',16)} 导出明细</button>
      </div>
      <div class="ld-filter">
        <select data-filter="nid" aria-label="用工需求">${option(0,'全部需求',filters.nid)}
          ${choices.map(n=>option(n.id,label(n),filters.nid)).join('')}</select>
        <select data-filter="date" aria-label="用工日期">${option('','全部日期',filters.date)}
          ${dates.map(d=>option(d,d,filters.date)).join('')}</select>
        <select data-filter="stage" aria-label="核时状态">${option('','全部状态',filters.stage)}
          ${stages.map(st=>option(st,st==='已排班'?'已排班待核':st,filters.stage)).join('')}</select>
      </div>
      <div class="kpis ld-kpis">
        ${card('已核费用',moneyCents(sum(paid,'amount')),`已核 ${paid.length} 人次 · 未到岗 ${absent}`,'ld-key')}
        ${card('实核净工时',hours(sum(paid,'minutes'))+' 小时','实到时长扣除休息')}
        ${card('同工时临招参考',moneyCents(sum(paid,'reference')),'按各单临招时薪折算')}
        ${card('参考差额',moneyCents(delta),delta<0?'已核费用超过临招参考':'临招参考减已核费用',delta<0?'ld-negative':'ld-positive')}
      </div>
      ${pending.length ? `<section class="card ld-pending">
        <div class="between wrap">
          <div class="row">${icon('clock',18)}<b>待核时 ${pending.length} 人次</b></div>
          <span>计划 ${hours(sum(pending,'planned'))} 小时 · 预估 <b class="num">${moneyCents(sum(pending,'estimate'))}</b></span>
        </div>
        ${groups.map(n=>`<div class="between ld-todo">
          <div><b>#${n.id} ${esc(n.site)} · ${esc(n.job)}</b>
          <small>${esc(n.dept)} · ${n.date} ${n.start}–${n.end}</small></div>
          ${canAttend(n)?`<button class="btn primary sm" data-attend="${n.id}">去核时 ${icon('arrow',15)}</button>`:'<span class="tag warn">待用人方核时</span>'}
        </div>`).join('')}
        <div class="small muted">排班预估未计入已核费用，最终按实际净工时计算。</div>
      </section>`:''}
      <section class="card ld-detail">
        <div class="ld-heading">
          <div class="between wrap">
            <h2>钟点工费用明细</h2><span class="small muted">当前筛选共 ${rows.length} 人次</span>
          </div>
          ${split?`<div class="ld-split"><span class="muted">${sides}实核</span>${split}</div>`:''}
          <div class="small muted">费用归实际用人部门。按人按班计算到分，参考差额仅供比较，不代表实际节省或工资发放。</div>
        </div>
        ${rows.length ? `<div class="table-wrap"><table>
          <thead><tr><th>人员 / 原部门</th><th>需求 / 用人部门</th><th>日期 / 计划</th>
          <th>实际出勤</th><th>时薪 / 净工时</th><th>状态</th><th>已核费用</th></tr></thead>
          <tbody>${rows.slice(0,filters.limit).map(rowHtml).join('')}</tbody>
        </table></div>` : '<div class="empty">当前没有符合条件的排班或核时记录</div>'}
        ${rows.length>filters.limit?`<div class="ld-more"><button class="btn sm" data-more>显示更多 ${icon('down',15)}</button></div>`:''}
      </section>`;
    root.querySelectorAll('[data-view]').forEach(button => button.onclick = () => {
      if (active(button.dataset.view)) return;
      Object.assign(filters, {out:button.dataset.view==='out',stage:'',date:'',nid:0,limit:12});
      paint();
    });
    root.querySelectorAll('[data-filter]').forEach(select => select.onchange = () => {
      const key = select.dataset.filter;
      filters[key] = key==='nid' ? Number(select.value) : select.value;
      if (key==='dept') Object.assign(filters, {nid:0,date:''});
      if (key==='date') filters.nid = 0;
      if (key==='nid') filters.date = '';
      filters.limit = 12;
      paint();
    });
    root.querySelector('[data-export]').onclick = () => download(ctx,rows,filters.nid);
    root.querySelectorAll('[data-attend]').forEach(btn=>btn.onclick=()=>ctx.attend(Number(btn.dataset.attend)));
    const more = root.querySelector('[data-more]');
    if (more) more.onclick = () => { filters.limit += 12; paint(); };
  }

  function rowHtml({n,a,w,waiting,billed,amount,estimate}) {
    return `<tr>
      <td><b>${esc(w.name)}</b><small>${esc(a.owner)} · ${esc(w.code)}</small></td>
      <td data-label="用工"><span>#${n.id} ${esc(n.site)} · ${esc(n.job)}<small>${esc(n.dept)}</small></span></td>
      <td data-label="计划"><span>${n.date}<small>${n.start}–${n.end}</small></span></td>
      <td data-label="实到"><span>${billed?`${a.actual_start}–${a.actual_end}<small>休息 ${a.rest} 分钟</small>`:'—'}
        ${a.reason?`<small class="ld-reason">${esc(a.reason)}</small>`:''}</span></td>
      <td data-label="时薪 / 工时"><span>${money(a.rate)}/时<small>${waiting?'待核时':hours(a.minutes)+' 小时'}</small></span></td>
      <td><span class="tag ${waiting?'warn':billed?'good':'bad'}">${esc(a.stage)}</span></td>
      <td data-label="已核费用"><span>${waiting?`—<small>预估 ${moneyCents(estimate)}</small>`:`<b class="num">${moneyCents(amount)}</b>`}</span></td>
    </tr>`;
  }
  paint();
}
