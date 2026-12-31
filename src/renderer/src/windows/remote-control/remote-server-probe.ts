export function checkRemoteConnection(address: string, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address)

    function finish(error?: string) {
      clearTimeout(timeout)
      socket.onopen = null
      socket.onmessage = null
      socket.onerror = null
      socket.onclose = null
      socket.close()
      if (error) {
        reject(new Error(error))
      } else {
        resolve()
      }
    }

    const unavailable = '无法连接远控服务，请检查地址、证书和反向代理设置。'
    const timeout = setTimeout(() => finish('远控服务连接超时，请检查地址和网络。'), timeoutMs)
    socket.onopen = () => socket.send(JSON.stringify({ type: 'probe', version: 1 }))
    socket.onerror = () => finish(unavailable)
    socket.onclose = () => finish(unavailable)

    socket.onmessage = event => {
      try {
        const response = JSON.parse(event.data)
        finish(response?.type === 'probe.ready' && response.version === 1 ? undefined : '此地址未提供兼容的远控服务。')
      } catch {
        finish('此地址未提供兼容的远控服务。')
      }
    }
  })
}
