import { invoke, isTauri } from '@tauri-apps/api/core'

const textInputTypes = ['text', 'search', 'tel', 'url', 'email', 'password', 'number']

let closeCurrentMenu: (() => void) | undefined

export function openInputContextMenu(event: MouseEvent) {
  closeCurrentMenu?.()

  const target = event.target instanceof HTMLElement ? event.target : null
  const input = target?.closest<HTMLInputElement | HTMLTextAreaElement>('input:not(:disabled), textarea:not(:disabled)')
  const textInput = input instanceof HTMLInputElement && textInputTypes.includes(input.type)
  if (!textInput && !(input instanceof HTMLTextAreaElement)) {
    if (!target?.isContentEditable) {
      event.preventDefault()
    }
    return
  }

  event.preventDefault()
  input.focus({ preventScroll: true })

  const layer = document.createElement('div')
  layer.className = 'input-context-layer'
  layer.setAttribute('popover', 'manual')

  const menu = document.createElement('div')
  menu.className = 'input-context-menu'
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', '输入框编辑操作')
  const status = document.createElement('div')
  status.className = 'input-context-menu-status'
  status.setAttribute('role', 'status')
  status.hidden = true

  const controller = new AbortController()
  const { signal } = controller

  function close() {
    if (signal.aborted) return
    controller.abort()
    closeCurrentMenu = undefined
    menu.dataset.closing = 'true'
    const motion = menu.getAnimations?.() ?? []
    void Promise.allSettled(motion.map(animation => animation.finished)).then(() => layer.remove())
  }

  function restoreInputFocus() {
    input?.focus({ preventScroll: true })
  }

  closeCurrentMenu = close

  const canCopy = !(input instanceof HTMLInputElement && input.type === 'password')
  const hasSelection = input.selectionStart === null || input.selectionStart !== input.selectionEnd
  const actions = [
    { label: '剪切', command: 'cut', disabled: input.readOnly || !canCopy || !hasSelection },
    { label: '复制', command: 'copy', disabled: !canCopy || !hasSelection },
    { label: '粘贴', command: 'paste', disabled: input.readOnly || !isTauri() },
    { label: '全选', command: 'selectAll', disabled: !input.value }
  ]

  const buttons = actions.map(({ label, command, disabled }) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.tabIndex = -1
    button.setAttribute('role', 'menuitem')
    button.textContent = label
    button.disabled = disabled
    button.addEventListener('click', async () => {
      if (signal.aborted) return
      if (command === 'paste') {
        try {
          const text = await invoke<string | null>('read_clipboard_text')
          if (signal.aborted || !input.isConnected) return
          restoreInputFocus()
          if (text) {
            document.execCommand('insertText', false, text)
          }
          close()
        } catch {
          if (!signal.aborted) {
            status.textContent = '无法读取剪贴板，请用 Ctrl+V 粘贴。'
            status.hidden = false
          }
        }
        return
      }

      restoreInputFocus()
      document.execCommand(command)
      close()
    })
    menu.append(button)
    return button
  }).filter(button => !button.disabled)

  menu.append(status)
  layer.append(menu)
  document.body.append(layer)
  layer.showPopover?.()
  const rect = input.getBoundingClientRect()
  const keyboard = event.button === 0 && event.clientX === 0 && event.clientY === 0
  const x = keyboard ? rect.left : event.clientX
  const y = keyboard ? rect.bottom : event.clientY
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`
  let activeIndex = keyboard && buttons.length ? 0 : -1

  function highlight(index: number) {
    buttons[activeIndex]?.removeAttribute('data-keyboard-active')
    activeIndex = index
    buttons[activeIndex]?.setAttribute('data-keyboard-active', '')
  }

  highlight(activeIndex)
  layer.addEventListener('pointerdown', pointer => pointer.preventDefault())

  layer.addEventListener('click', click => {
    if (click.target === layer) {
      close()
      restoreInputFocus()
    }
  })
  layer.addEventListener('wheel', wheel => wheel.preventDefault(), { passive: false })
  layer.addEventListener('touchmove', touch => touch.preventDefault(), { passive: false })
  window.addEventListener('blur', close, { signal })
  window.addEventListener('resize', close, { signal })
  window.addEventListener('keydown', key => {
    key.preventDefault()
    key.stopImmediatePropagation()

    if (key.key === 'Escape' || key.key === 'Tab') {
      close()
    } else if (key.key === 'Enter' || key.key === ' ') {
      buttons[activeIndex]?.click()
    } else if (buttons.length && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key.key)) {
      const step = key.key === 'ArrowDown' ? 1 : -1
      const next = key.key === 'Home' || (activeIndex < 0 && step === 1) ? 0
        : key.key === 'End' || activeIndex < 0 ? buttons.length - 1
          : (activeIndex + step + buttons.length) % buttons.length
      highlight(next)
    }
  }, { capture: true, signal })
}
