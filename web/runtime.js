window.demo = {
  local:true, ready: Promise.resolve(),
  async send(data) {
    const r=await fetch('./api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(15000)})
    if(!r.ok) throw Error('连接失败，请检查本地服务')
    return r.json()
  }
}
