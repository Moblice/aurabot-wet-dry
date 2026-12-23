/* AuraBot custom panel: runs through new Function(React, h, ui, call), so this
   file is a function body ending with the component (no imports or JSX). */
const e = React.createElement

function Panel(props) {
  const [armed, setArmed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [status, setStatus] = React.useState('')
  const running = Boolean(props.running)
  const settings = props.settings || {}
  const stockOn = settings.stockFish !== false
  const btn = ui.Btn || 'button'

  const run = () => {
    if (!armed) {
      setArmed(true)
      setStatus('')
      return
    }
    setBusy(true)
    setStatus('正在清理鱼塘会话窗口并投放新鱼苗…')
    Promise.resolve(props.call('/renovate', { confirm: true }))
      .then((result) => {
        const ok = Boolean(result && result.ok)
        const message = (result && result.message) || (ok ? '鱼塘装修完成。' : '鱼塘装修失败。')
        setStatus(message)
        setArmed(false)
        if (props.toast) props.toast(message, ok ? 'ok' : 'err')
        if (ok && props.reload) return props.reload()
      })
      .catch((error) => {
        const message = '装修鱼塘失败：' + String((error && error.message) || error)
        setStatus(message)
        setArmed(false)
        if (props.toast) props.toast(message, 'err')
      })
      .finally(() => setBusy(false))
  }

  return e(
    'section',
    { className: 'ab-card' },
    e('h3', null, '装修鱼塘'),
    e(
      'p',
      { className: 'ab-desc' },
      '永久删除鱼塘工作区里的所有子任务会话窗口（不是归档，删除后不可恢复），清空后按「鱼塘繁荣度」重新投放鱼苗。当前投放鱼苗：' +
        (stockOn ? '已开启' : '已关闭'),
    ),
    e(
      'div',
      { className: 'ab-flex', style: { gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
      e(
        btn,
        {
          kind: armed ? 'danger' : 'secondary',
          disabled: busy || !running,
          onClick: run,
        },
        busy ? '装修中…' : armed ? '确认装修鱼塘' : '装修鱼塘',
      ),
      armed && !busy
        ? e(
            btn,
            {
              kind: 'ghost',
              onClick: () => {
                setArmed(false)
                setStatus('')
              },
            },
            '取消',
          )
        : null,
    ),
    armed
      ? e(
          'p',
          { className: 'ab-note warn' },
          '二次确认：再点一次「确认装修鱼塘」将永久删除鱼塘工作区里的所有子任务会话窗口，无法恢复。',
        )
      : null,
    status ? e('p', { className: 'ab-small ab-muted' }, status) : null,
  )
}

return Panel
