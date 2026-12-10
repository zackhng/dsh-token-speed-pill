/**
 * Token-speed pill: a live tokens-per-second indicator in the composer tool
 * row, just left of the model selector. It is always visible — tracking the
 * live rate while an assistant response streams, holding the last rate
 * through brief pauses between steps, and showing the session average at
 * true idle. Styled as a rounded chip in the Claude skin's accent color.
 *
 * The pill estimates generated tokens from the running assistant chat node
 * (about 4 characters per token, mirroring the dsh-token-meter heuristic),
 * prefers exact provider usage when a node carries it mid-stream, and draws
 * a scrolling sparkline of the recent rate beside the numeric readout.
 */
window.__ModuleLoader__.load({
  id: '@local/token-speed-pill',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'token-speed'
    const dictionaries = {
      en: {
        'pill.speed': '{tps} tok/s',
        'pill.title': 'Live generation speed, estimated from streamed text (about 4 characters per token). The curve shows the last 5 seconds; brief pauses hold the last rate, and at idle the readout shows the session average.',
      },
      zh: {
        'pill.speed': '{tps} tok/s',
        'pill.title': '实时生成速度，按流式文本估算（约 4 个字符 ≈ 1 个 token）。曲线显示最近 5 秒；步骤间短暂停顿保持上次速度，空闲时显示本会话平均速度。',
      },
    }

    const CHARS_PER_TOKEN = 4
    const BLOCK_OVERHEAD = 4
    const WINDOW_MS = 3000
    const MIN_WINDOW_MS = 400
    const TICK_MS = 500
    const GRACE_MS = 4000
    const HISTORY_WINDOW_MS = 5000
    const HISTORY_MIN_GAP_MS = 250
    const SPARK_W = 48
    const SPARK_H = 16

    function estimateTokens(blocks) {
      let chars = 0
      let count = 0
      for (const block of blocks) {
        count += 1
        if (block.kind === 'text' || block.kind === 'reasoning') chars += block.text.length
        else if (block.kind === 'tool-call') chars += block.name.length + block.argsRaw.length
      }
      return Math.ceil(chars / CHARS_PER_TOKEN) + BLOCK_OVERHEAD * count
    }

    function findRunningAssistant(nodes) {
      if (!nodes) return null
      const values = typeof nodes.values === 'function' ? nodes.values() : Object.values(nodes)
      let best = null
      for (const node of values) {
        if (!node || node.kind !== 'assistant-step' || !node.data || node.data.status !== 'running') continue
        // Prefer the furthest-along step if more than one node is running.
        if (!best) best = node
        else {
          const a = node.data
          const b = best.data
          if (a.turn > b.turn || (a.turn === b.turn && a.step > b.step)) best = node
        }
      }
      return best
    }

    function formatTps(tps) {
      return tps >= 10 ? String(Math.round(tps)) : tps.toFixed(1)
    }

    // Scrolling speed curve: newest sample pinned to the right edge, older
    // samples scroll left and fall off after HISTORY_WINDOW_MS. Flat baseline
    // while idle.
    function Sparkline({ history }) {
      const pad = 1.5
      const baseline = SPARK_H - pad
      const now = performance.now()
      const maxV = Math.max(1, ...history.map((p) => p.v))
      const pts = history.map((entry) => ({
        x: Math.max(0, SPARK_W - ((now - entry.t) / HISTORY_WINDOW_MS) * SPARK_W),
        y: baseline - (entry.v / maxV) * (baseline - pad),
      }))
      const children = []
      if (pts.length >= 2) {
        children.push(h('polyline', {
          points: pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
        const lastPt = pts[pts.length - 1]
        children.push(h('circle', {
          cx: lastPt.x.toFixed(1), cy: lastPt.y.toFixed(1), r: 1.6, fill: 'currentColor',
        }))
      } else {
        children.push(h('line', {
          x1: 0, y1: baseline, x2: SPARK_W, y2: baseline,
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', opacity: 0.4,
        }))
      }
      return h('svg', {
        viewBox: `0 0 ${SPARK_W} ${SPARK_H}`,
        width: SPARK_W,
        height: SPARK_H,
        'aria-hidden': true,
        style: { width: SPARK_W, height: SPARK_H, flex: 'none' },
      }, ...children)
    }

    // Claude-skin-compatible chip: a fully rounded hairline chip that picks
    // up the skin's terracotta accent while generating and fades to a muted
    // label at idle. Every color is a theme token with a static fallback, so
    // the pill follows whichever skin/tone is active.
    const ACCENT = 'var(--dsh-tone-accent, var(--dsw-alias-brand-primary, #d97757))'
    const MUTED = 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, #6e6a60))'
    const anchorStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      boxSizing: 'border-box',
      gap: 6,
      minWidth: 0,
      maxWidth: '100%',
      height: 24,
      padding: '0 9px',
      borderRadius: 999,
      border: '1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, .28))',
      fontSize: 'var(--dsh-content-font-size-secondary, 13px)',
      lineHeight: 1,
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
      transition: 'color 160ms ease, background-color 160ms ease',
    }
    const labelStyle = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }

    function TokenSpeedPill({ useChat, t }) {
      const node = useChat((snapshot) => findRunningAssistant(snapshot && snapshot.nodes))
      const stateRef = React.useRef({
        key: null, source: null, samples: [], history: [], lastTps: 0,
        session: { tokens: 0, ms: 0 }, curGen: null, gapSince: null,
      })
      const [, setTick] = React.useState(0)
      const running = node !== null

      // Sample the current estimate after every render while a response streams.
      React.useEffect(() => {
        const state = stateRef.current
        const now = performance.now()
        if (!node) {
          if (state.gapSince === null) {
            // A pause began (e.g. between steps): close out the finished
            // generation's totals, but keep the window, history and last rate
            // so the readout holds steady instead of snapping to the average.
            if (state.curGen || state.lastTps > 0 || state.samples.length > 0) {
              state.gapSince = now
              const cur = state.curGen
              if (cur) {
                state.session.tokens += cur.tokens
                state.session.ms += Math.max(0, Date.now() - cur.start)
                state.curGen = null
              }
            }
          } else if (now - state.gapSince >= GRACE_MS) {
            // The pause outlived the grace window: treat it as true idle.
            state.key = null
            state.source = null
            state.samples = []
            state.history = []
            state.lastTps = 0
            state.gapSince = null
            setTick((n) => (n + 1) % 1000000) // repaint with the idle readout
          }
          return
        }
        state.gapSince = null
        const key = `${node.data.turn}:${node.data.step}`
        const usage = node.data.usage
        const exact = usage && typeof usage === 'object' && typeof usage.outputTokens === 'number'
          ? usage.outputTokens
          : null
        const source = exact !== null ? 'exact' : 'estimate'
        const tokens = exact !== null ? exact : estimateTokens(node.data.blocks || [])
        if (state.key !== key || state.source !== source) {
          // New step, or the token source flipped (estimator ↔ provider
          // usage): restart the rate window. History is kept so the sparkline
          // stays continuous across steps within a response.
          state.key = key
          state.source = source
          state.samples = []
        }
        // Track the current generation so its totals can feed the session
        // average when it finishes.
        if (!state.curGen || state.curGen.key !== key) {
          const start = typeof node.data.time === 'number' && node.data.time > 0
            ? node.data.time
            : Date.now()
          state.curGen = { key, start, tokens: 0 }
        }
        state.curGen.tokens = tokens
        const last = state.samples[state.samples.length - 1]
        if (!last || tokens >= last.tokens) state.samples.push({ t: now, tokens })
        else state.samples = [{ t: now, tokens }]
        while (state.samples.length > 2 && now - state.samples[0].t > WINDOW_MS) state.samples.shift()
        // Record the current rate for the sparkline (throttled by time).
        const lastH = state.history[state.history.length - 1]
        if (!lastH || now - lastH.t >= HISTORY_MIN_GAP_MS) {
          state.history.push({ t: now, v: state.lastTps || 0 })
          while (state.history.length > 2 && now - state.history[0].t > HISTORY_WINDOW_MS) state.history.shift()
        }
      })

      // Refresh the readout between chunk arrivals. During a pause between
      // steps, keep ticking so the curve keeps scrolling until the grace
      // window expires and the state finalizes.
      React.useEffect(() => {
        const timer = setInterval(() => {
          const st = stateRef.current
          if (running || st.gapSince !== null) setTick((n) => (n + 1) % 1000000)
        }, TICK_MS)
        return () => clearInterval(timer)
      }, [running])

      let liveTps = null
      const samples = stateRef.current.samples
      if (running && samples.length > 0) {
        const first = samples[0]
        const last = samples[samples.length - 1]
        const spanMs = last.t - first.t
        if (spanMs >= MIN_WINDOW_MS && last.tokens > first.tokens) {
          liveTps = (last.tokens - first.tokens) / (spanMs / 1000)
        } else if (last.tokens > 0 && typeof node.data.time === 'number' && node.data.time > 0) {
          // Too early for a window rate: average since the first visible chunk.
          const elapsedMs = Date.now() - node.data.time
          if (elapsedMs > 250) liveTps = last.tokens / (elapsedMs / 1000)
        }
      }
      // Always visible and pause-smooth: prefer the live window rate; while a
      // brief pause (or a new step) has no rate yet, hold the last one; only
      // at true idle fall back to the session average.
      const st = stateRef.current
      let tps
      if (liveTps !== null && Number.isFinite(liveTps) && liveTps > 0) {
        tps = liveTps
        st.lastTps = liveTps
      } else if (st.lastTps > 0) {
        tps = st.lastTps
      } else {
        const sess = st.session
        tps = sess.ms > 0 ? sess.tokens / (sess.ms / 1000) : 0
      }

      // Active while generating or holding through a pause; muted at idle.
      const active = running || st.gapSince !== null
      return h('span', {
        style: {
          ...anchorStyle,
          color: active ? ACCENT : MUTED,
          backgroundColor: active
            ? 'color-mix(in srgb, var(--dsh-tone-accent, #d97757) 10%, transparent)'
            : 'transparent',
        },
        title: t('pill.title'),
      },
        h(Sparkline, { history: stateRef.current.history }),
        h('span', { style: labelStyle }, t('pill.speed', { tps: formatTps(tps) })),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'token-speed-pill.locale')
        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: 'token-speed',
          order: 1,
          locale: NS,
        }, TokenSpeedPill))
      },
    }
  },
})