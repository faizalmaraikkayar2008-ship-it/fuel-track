import { useEffect, useRef } from 'react'

const VIEW_WIDTH = 680
const VIEW_HEIGHT = 360
const OUTLET_X = 430
const OUTLET_Y = 185
const NOZZLE_PIVOT_X = 506
const NOZZLE_PIVOT_Y = 198
const NOZZLE_SCALE = 0.45
const NOZZLE_AIM_ANGLE = -30
const IDLE_ANGLE = -145
const IDLE_FLIP = IDLE_ANGLE > 90 || IDLE_ANGLE < -90
const IDLE_ROTATION = IDLE_FLIP
  ? IDLE_ANGLE - (180 - NOZZLE_AIM_ANGLE)
  : IDLE_ANGLE - NOZZLE_AIM_ANGLE

type Aim = {
  angle: number
  active: boolean
  expiresAt: number
}

export default function InteractiveFuelPump() {
  const svgRef = useRef<SVGSVGElement>(null)
  const nozzleRef = useRef<SVGGElement>(null)
  const targetRef = useRef<Aim>({
    angle: IDLE_ANGLE,
    active: false,
    expiresAt: 0
  })

  useEffect(() => {
    let animationFrame = 0
    let previousTime = 0
    let angle = IDLE_ANGLE
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const aimAt = (clientX: number, clientY: number, touch = false) => {
      const svg = svgRef.current
      if (!svg) return
      const bounds = svg.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const anchorX = bounds.left + (NOZZLE_PIVOT_X / VIEW_WIDTH) * bounds.width
      const anchorY = bounds.top + (NOZZLE_PIVOT_Y / VIEW_HEIGHT) * bounds.height
      const dx = (clientX - anchorX) * (VIEW_WIDTH / bounds.width)
      const dy = (clientY - anchorY) * (VIEW_HEIGHT / bounds.height)
      const target = targetRef.current
      target.angle = Math.atan2(dy, dx) * (180 / Math.PI)
      target.active = true
      target.expiresAt = touch ? performance.now() + 1500 : Number.POSITIVE_INFINITY
    }

    const handlePointerMove = (event: PointerEvent) => {
      aimAt(event.clientX, event.clientY, event.pointerType === 'touch')
    }
    const handlePointerDown = (event: PointerEvent) => {
      aimAt(event.clientX, event.clientY, event.pointerType === 'touch')
    }
    const handlePointerUp = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        targetRef.current.expiresAt = performance.now() + 1500
      }
    }
    const handleTouch = (event: TouchEvent) => {
      const touch = event.touches[0] ?? event.changedTouches[0]
      if (touch) aimAt(touch.clientX, touch.clientY, true)
    }
    const handleTouchEnd = () => {
      targetRef.current.expiresAt = performance.now() + 1500
    }
    const handleClick = (event: MouseEvent) => {
      aimAt(event.clientX, event.clientY)
    }
    const handlePointerLeave = () => {
      targetRef.current.active = false
    }

    const draw = (time: number) => {
      const target = targetRef.current
      const idle = !target.active || time > target.expiresAt
      if (idle) target.active = false
      const targetAngle = idle
        ? IDLE_ANGLE + (reducedMotion ? 0 : Math.sin(time / 850) * 1.2)
        : target.angle
      const deltaTime = previousTime ? Math.min(time - previousTime, 40) : 16
      previousTime = time
      const smoothing = reducedMotion ? 1 : 1 - Math.exp(-deltaTime / 110)
      let angleDifference = ((targetAngle - angle + 540) % 360) - 180
      angle += angleDifference * smoothing

      const normalizedAngle = ((angle + 180) % 360 + 360) % 360 - 180
      const flipHorizontally = normalizedAngle > 90 || normalizedAngle < -90
      const nozzleRotation = flipHorizontally
        ? normalizedAngle - (180 - NOZZLE_AIM_ANGLE)
        : normalizedAngle - NOZZLE_AIM_ANGLE
      nozzleRef.current?.setAttribute(
        'transform',
        `translate(${NOZZLE_PIVOT_X} ${NOZZLE_PIVOT_Y}) rotate(${nozzleRotation.toFixed(1)}) scale(${flipHorizontally ? -NOZZLE_SCALE : NOZZLE_SCALE} ${NOZZLE_SCALE})`
      )
      animationFrame = window.requestAnimationFrame(draw)
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerdown', handlePointerDown, { passive: true })
    window.addEventListener('pointerup', handlePointerUp, { passive: true })
    window.addEventListener('pointercancel', handlePointerLeave, { passive: true })
    window.addEventListener('pointerleave', handlePointerLeave, { passive: true })
    window.addEventListener('touchstart', handleTouch, { passive: true })
    window.addEventListener('touchmove', handleTouch, { passive: true })
    window.addEventListener('touchend', handleTouchEnd, { passive: true })
    window.addEventListener('click', handleClick, { passive: true })
    animationFrame = window.requestAnimationFrame(draw)

    return () => {
      window.cancelAnimationFrame(animationFrame)
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerLeave)
      window.removeEventListener('pointerleave', handlePointerLeave)
      window.removeEventListener('touchstart', handleTouch)
      window.removeEventListener('touchmove', handleTouch)
      window.removeEventListener('touchend', handleTouchEnd)
      window.removeEventListener('click', handleClick)
    }
  }, [])

  return (
    <svg
      ref={svgRef}
      className="interactive-fuel-pump"
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="Centered FuelTrack IndianOil-style dispenser with an interactive green nozzle."
    >
      <defs>
        <linearGradient id="pump-body" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".58" stopColor="#f4f6f8" />
          <stop offset="1" stopColor="#cbd3dc" />
        </linearGradient>
        <linearGradient id="pump-canopy" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".55" stopColor="#e9edf1" />
          <stop offset="1" stopColor="#b9c3ce" />
        </linearGradient>
        <linearGradient id="display-glass" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#102d3a" />
          <stop offset="1" stopColor="#071922" />
        </linearGradient>
        <linearGradient id="nozzle-green" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#22c55e" />
          <stop offset=".48" stopColor="#16a34a" />
          <stop offset="1" stopColor="#15803d" />
        </linearGradient>
        <linearGradient id="nozzle-chrome" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#e2e8f0" />
          <stop offset=".5" stopColor="#94a3b8" />
          <stop offset="1" stopColor="#cbd5e1" />
        </linearGradient>
        <filter id="pump-shadow" x="-.3" y="-.2" width="1.7" height="1.6">
          <feDropShadow dx="0" dy="8" stdDeviation="7" floodColor="#183454" floodOpacity=".17" />
        </filter>
        <filter id="display-glow" x="-.25" y="-.5" width="1.5" height="2">
          <feGaussianBlur stdDeviation="2.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <ellipse cx="340" cy="329" rx="132" ry="13" fill="#183454" opacity=".1" />
      <g transform="translate(120 0)" filter="url(#pump-shadow)">
        <rect x="121" y="52" width="191" height="264" rx="16" fill="url(#pump-body)" stroke="#aeb9c4" strokeWidth="3" />
        <path d="M127 72h9v229h-9zM297 72h9v229h-9z" fill="#c6ced7" opacity=".8" />

        <rect x="108" y="32" width="224" height="48" rx="11" fill="url(#pump-canopy)" stroke="#aeb9c4" strokeWidth="2" />
        <rect x="116" y="39" width="208" height="30" rx="6" fill="#fbfcfd" stroke="#d0d7df" />
        <text x="220" y="58" textAnchor="middle" fill="#1e3a8a" fontSize="13" fontWeight="900" letterSpacing="2">SGLT</text>
        <path d="M121 64h198v5H121z" fill="#f97316" />
        <path d="M121 69h198v3H121z" fill="#183b69" />
        <path d="M123 76h193v7H123z" fill="#e1e6eb" />

        <rect x="145" y="91" width="150" height="54" rx="8" fill="#9ba8b5" stroke="#687686" strokeWidth="2" />
        <rect x="151" y="97" width="138" height="42" rx="5" fill="url(#display-glass)" />
        <text x="220" y="125" textAnchor="middle" fill="#8effc0" fontSize="19" fontWeight="800" letterSpacing="2" filter="url(#display-glow)">FUELTRACK</text>

        <rect x="137" y="154" width="165" height="80" rx="8" fill="#f7f8fa" stroke="#c6ced7" strokeWidth="2" />
        <rect x="145" y="162" width="72" height="34" rx="6" fill="#e8f6e9" stroke="#f97316" strokeWidth="2" />
        <circle cx="155" cy="179" r="4" fill="#f97316" />
        <text x="183" y="183" textAnchor="middle" fill="#16803c" fontSize="9" fontWeight="800" letterSpacing=".4">PETROL</text>
        <rect x="223" y="162" width="71" height="34" rx="6" fill="#e7f0ff" stroke="#2563eb" strokeWidth="2" />
        <circle cx="233" cy="179" r="4" fill="#2563eb" />
        <text x="262" y="183" textAnchor="middle" fill="#1d4ed8" fontSize="9" fontWeight="800" letterSpacing=".4">DIESEL</text>
        <rect x="145" y="203" width="149" height="23" rx="4" fill="#183b69" />
        <text x="219.5" y="219" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="800" letterSpacing="2">FAIZAL</text>

        <rect x="137" y="241" width="165" height="51" rx="7" fill="#fff" stroke="#d1d8df" strokeWidth="2" />
        <circle cx="219.5" cy="266" r="24" fill="#f97316" />
        <circle cx="219.5" cy="266" r="20" fill="none" stroke="#ffb05c" strokeWidth="1.5" />
        <path d="M196 260h47v12h-47z" fill="#183b69" />
        <text x="219.5" y="268.5" textAnchor="middle" fill="#ffffff" fontSize="7.5" fontWeight="700">IndianOil</text>
        <path d="M133 297h174v7H133z" fill="#f97316" />
        <path d="M133 304h174v7H133z" fill="#183b69" />
        <path d="M138 313h164" stroke="#aeb9c4" strokeWidth="3" strokeLinecap="round" />
      </g>

      <path d={`M ${OUTLET_X} ${OUTLET_Y} C 454 187 478 198 ${NOZZLE_PIVOT_X} ${NOZZLE_PIVOT_Y}`} fill="none" stroke="#1e293b" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx={OUTLET_X} cy={OUTLET_Y} r="12" fill="#334155" stroke="#94a3b8" strokeWidth="3" />
      <circle cx={OUTLET_X} cy={OUTLET_Y} r="5" fill="#111827" />

      <g ref={nozzleRef} transform={`translate(${NOZZLE_PIVOT_X} ${NOZZLE_PIVOT_Y}) rotate(${IDLE_ROTATION}) scale(${IDLE_FLIP ? -NOZZLE_SCALE : NOZZLE_SCALE} ${NOZZLE_SCALE})`}>
        <path d="M73-57c8-8 12-17 22-21l14 8q4 2 7 3l-3 7-13-7c-5-2-10 2-14 9l-7 10Z" fill="url(#nozzle-chrome)" stroke="#64748b" strokeWidth="2" strokeLinejoin="round" />
        <path d="m78-61 3-5 3 4 3-5 3 4 3-5 3 4 3-4" fill="none" stroke="#64748b" strokeWidth="2.5" strokeLinecap="round" />
        <path d="m111-69 7 3-3 6-7-4Z" fill="#334155" stroke="#e2e8f0" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M28-59q-4-9 8-13l27 6q14 3 18 15l4 10q3 10-7 15l-24 1-15-6-11-11Z" fill="url(#nozzle-green)" stroke="#15803d" strokeWidth="2" strokeLinejoin="round" />
        <path d="M34-66 61-60q10 2 13 10" fill="none" stroke="#86efac" strokeWidth="3" strokeLinecap="round" />
        <path d="m73-48 7 14q2 6-4 10l-25 8-20 18Q18 12 5 4L-1-2q-4-5 2-11l13-14q8-10 9-18" fill="url(#nozzle-green)" stroke="#15803d" strokeWidth="2" strokeLinejoin="round" />
        <path d="m20-8 7 6m-2-12 7 6m-1-12 7 6" fill="none" stroke="#166534" strokeWidth="2" strokeLinecap="round" opacity=".9" />
        <path d="M40-37c14-2 20 8 16 20l-4 10q-2 5-8 2-8-4-8-12" fill="none" stroke="#0f172a" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M42-34q10 4 6 12l-4 7" fill="none" stroke="#1e293b" strokeWidth="4" strokeLinecap="round" />
        <path d="M-7-5-2-9Q0-11 4-9l5 4v10L2 9-7 5Z" fill="#334155" stroke="#64748b" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="0" cy="0" r="7" fill="#475569" stroke="#cbd5e1" strokeWidth="2" />
        <circle cx="0" cy="0" r="3" fill="#1e293b" stroke="#0f172a" strokeWidth="1" />
      </g>
    </svg>
  )
}
