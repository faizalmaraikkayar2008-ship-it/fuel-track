import { useEffect, useRef, useState } from 'react'

const VIEW_WIDTH = 680
const VIEW_HEIGHT = 500
const HOSE_OUTLET = { x: 493, y: 180 }
const DOCK_POINT = { x: 438, y: 423 }
const DOCK_ANGLE = -90
const NOZZLE_SCALE = 0.42
const NOZZLE_AIM_ANGLE = -30
const NOZZLE_REACH = 50

type NozzleTarget = { x: number; y: number; angle: number }

function nozzleTransform(point: NozzleTarget) {
  const flipped = point.angle > 90 || point.angle < -90
  const rotation = flipped
    ? point.angle - (180 - NOZZLE_AIM_ANGLE)
    : point.angle - NOZZLE_AIM_ANGLE
  return `translate(${point.x.toFixed(1)} ${point.y.toFixed(1)}) rotate(${rotation.toFixed(1)}) scale(${flipped ? -NOZZLE_SCALE : NOZZLE_SCALE} ${NOZZLE_SCALE})`
}

function nozzlePaths() {
  return (
    <>
      <path d="M73-57c8-8 12-17 22-21l14 8q4 2 7 3l-3 7-13-7c-5-2-10 2-14 9l-7 10Z"
        fill="url(#nozzle-chrome)" stroke="#64748b" strokeWidth="2" strokeLinejoin="round" />
      <path d="m78-61 3-5 3 4 3-5 3 4 3-5 3 4 3-4" fill="none" stroke="#64748b" strokeWidth="2.5" strokeLinecap="round" />
      <path d="m111-69 7 3-3 6-7-4Z" fill="#334155" stroke="#e2e8f0" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M28-59q-4-9 8-13l27 6q14 3 18 15l4 10q3 10-7 15l-24 1-15-6-11-11Z"
        fill="url(#nozzle-green)" stroke="#15803d" strokeWidth="2" strokeLinejoin="round" />
      <path d="M34-66 61-60q10 2 13 10" fill="none" stroke="#86efac" strokeWidth="3" strokeLinecap="round" />
      <path d="m73-48 7 14q2 6-4 10l-25 8-20 18Q18 12 5 4L-1-2q-4-5 2-11l13-14q8-10 9-18"
        fill="url(#nozzle-green)" stroke="#15803d" strokeWidth="2" strokeLinejoin="round" />
      <path d="m20-8 7 6m-2-12 7 6m-1-12 7 6" fill="none" stroke="#166534" strokeWidth="2" strokeLinecap="round" />
      <path d="M40-37c14-2 20 8 16 20l-4 10q-2 5-8 2-8-4-8-12" fill="none" stroke="#0f172a" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M42-34q10 4 6 12l-4 7" fill="none" stroke="#1e293b" strokeWidth="4" strokeLinecap="round" />
      <path d="M-7-5-2-9Q0-11 4-9l5 4v10L2 9-7 5Z" fill="#334155" stroke="#64748b" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="0" cy="0" r="7" fill="#475569" stroke="#cbd5e1" strokeWidth="2" />
      <circle cx="0" cy="0" r="3" fill="#1e293b" stroke="#0f172a" strokeWidth="1" />
    </>
  )
}

export default function MiniaturePetrolBunk() {
  const [metersLit, setMetersLit] = useState(false)
  const svgRef = useRef<SVGSVGElement>(null)
  const activeNozzleRef = useRef<SVGGElement>(null)
  const activeHoseRef = useRef<SVGPathElement>(null)

  useEffect(() => {
    let timer = 0
    let animationFrame = 0
    let previousTime = 0
    let active = false
    let hasPointerTarget = false
    let current = { ...DOCK_POINT }
    let currentAngle = DOCK_ANGLE
    let target: NozzleTarget = { ...DOCK_POINT, angle: DOCK_ANGLE }

    const setTarget = (screenX: number, screenY: number) => {
      const svg = svgRef.current
      if (!svg) return
      const bounds = svg.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const x = Math.max(12, Math.min(VIEW_WIDTH - 12, (screenX - bounds.left) * VIEW_WIDTH / bounds.width))
      const y = Math.max(12, Math.min(VIEW_HEIGHT - 12, (screenY - bounds.top) * VIEW_HEIGHT / bounds.height))
      const dx = x - HOSE_OUTLET.x
      const dy = y - HOSE_OUTLET.y
      const angle = Math.atan2(dy, dx) * (180 / Math.PI)
      const radians = angle * (Math.PI / 180)
      target = {
        x: x - Math.cos(radians) * NOZZLE_REACH,
        y: y - Math.sin(radians) * NOZZLE_REACH,
        angle
      }
      hasPointerTarget = true
    }

    const activate = (screenX?: number, screenY?: number) => {
      if (screenX !== undefined && screenY !== undefined) {
        setTarget(screenX, screenY)
      } else if (!hasPointerTarget) {
        setTarget(window.innerWidth * .78, window.innerHeight * .48)
      }
      active = true
      setMetersLit(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        active = false
        setMetersLit(false)
      }, 1200)
    }

    const handleMouseMove = (event: MouseEvent) => activate(event.clientX, event.clientY)
    const handleTouch = (event: TouchEvent) => {
      const touch = event.touches[0] ?? event.changedTouches[0]
      if (touch) activate(touch.clientX, touch.clientY)
    }
    const handleScroll = () => activate()

    const draw = (time: number) => {
      const destination = active ? target : { ...DOCK_POINT, angle: DOCK_ANGLE }
      const deltaTime = previousTime ? Math.min(time - previousTime, 40) : 16
      previousTime = time
      const easing = 1 - Math.exp(-deltaTime / 125)
      current.x += (destination.x - current.x) * easing
      current.y += (destination.y - current.y) * easing
      const angleDelta = ((destination.angle - currentAngle + 540) % 360) - 180
      currentAngle += angleDelta * easing

      activeNozzleRef.current?.setAttribute('transform', nozzleTransform({
        ...current,
        angle: currentAngle
      }))
      const hosePath = active
        ? `M ${HOSE_OUTLET.x} ${HOSE_OUTLET.y} C ${HOSE_OUTLET.x + 62} ${HOSE_OUTLET.y + 24} ${current.x - 42} ${current.y - 38} ${current.x.toFixed(1)} ${current.y.toFixed(1)}`
        : `M ${HOSE_OUTLET.x} ${HOSE_OUTLET.y} C 557 204 552 392 ${DOCK_POINT.x} ${DOCK_POINT.y}`
      activeHoseRef.current?.setAttribute('d', hosePath)
      animationFrame = window.requestAnimationFrame(draw)
    }

    window.addEventListener('mousemove', handleMouseMove, { passive: true })
    window.addEventListener('touchstart', handleTouch, { passive: true })
    window.addEventListener('touchmove', handleTouch, { passive: true })
    window.addEventListener('scroll', handleScroll, { passive: true })
    animationFrame = window.requestAnimationFrame(draw)

    return () => {
      window.clearTimeout(timer)
      window.cancelAnimationFrame(animationFrame)
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('touchstart', handleTouch)
      window.removeEventListener('touchmove', handleTouch)
      window.removeEventListener('scroll', handleScroll)
    }
  }, [])

  return (
    <svg
      ref={svgRef}
      className={`miniature-petrol-bunk${metersLit ? ' is-lit' : ''}`}
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label="IndianOil SGLT fuel dispenser with two digital meters and one interactive petrol nozzle."
    >
      <defs>
        <linearGradient id="dispenser-shell" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#f8fafc" />
          <stop offset=".58" stopColor="#cbd5df" />
          <stop offset="1" stopColor="#8996a5" />
        </linearGradient>
        <linearGradient id="header-panel" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#f8fafc" />
          <stop offset=".55" stopColor="#c5ced8" />
          <stop offset="1" stopColor="#9da9b6" />
        </linearGradient>
        <linearGradient id="meter-glass" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#071820" />
          <stop offset="1" stopColor="#102d3a" />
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
        <filter id="meter-glow" x="-.5" y="-.7" width="2" height="2.4">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <filter id="dispenser-shadow" x="-.3" y="-.2" width="1.6" height="1.5">
          <feDropShadow dx="0" dy="10" stdDeviation="8" floodColor="#14253a" floodOpacity=".2" />
        </filter>
      </defs>

      <ellipse cx="340" cy="477" rx="190" ry="15" fill="#1e293b" opacity=".12" />
      <g filter="url(#dispenser-shadow)">
        <rect x="170" y="43" width="340" height="423" rx="19" fill="url(#dispenser-shell)" stroke="#748292" strokeWidth="3" />
        <path d="M182 66h11v379h-11zM487 66h11v379h-11z" fill="#778594" opacity=".58" />

        <rect x="188" y="54" width="304" height="62" rx="8" fill="url(#header-panel)" stroke="#697888" strokeWidth="2" />
        <path d="M198 62h284v5H198z" fill="#fff" opacity=".65" />
        <text x="340" y="98" textAnchor="middle" fill="#1e3a8a" fontSize="27" fontWeight="900" letterSpacing="3">SGLT</text>

        <rect x="188" y="123" width="304" height="124" rx="8" fill="#abb5c0" stroke="#687686" strokeWidth="2" />
        <rect x="197" y="132" width="121" height="78" rx="6" fill="#566575" stroke="#293847" strokeWidth="2" />
        <rect x="204" y="139" width="107" height="64" rx="4" fill="url(#meter-glass)" />
        <rect className="meter-backlight" x="206" y="141" width="103" height="60" rx="3" fill="#e0f2fe" />
        <text x="210" y="154" fill="#78909b" fontSize="7" fontWeight="700" letterSpacing="1">VOLUME / AMOUNT</text>
        <text className="meter-digit" x="257" y="176" textAnchor="middle" fill="#5a7983" fontSize="17" fontWeight="900" letterSpacing="1">1126.90</text>
        <text className="meter-digit" x="257" y="195" textAnchor="middle" fill="#5a7983" fontSize="13" fontWeight="800" letterSpacing="1">10.00</text>

        <rect x="362" y="132" width="121" height="78" rx="6" fill="#566575" stroke="#293847" strokeWidth="2" />
        <rect x="369" y="139" width="107" height="64" rx="4" fill="url(#meter-glass)" />
        <rect className="meter-backlight" x="371" y="141" width="103" height="60" rx="3" fill="#e0f2fe" />
        <text x="375" y="154" fill="#78909b" fontSize="7" fontWeight="700" letterSpacing="1">VOLUME / AMOUNT</text>
        <text className="meter-digit" x="422" y="176" textAnchor="middle" fill="#5a7983" fontSize="17" fontWeight="900" letterSpacing="1">100.00</text>
        <text className="meter-digit" x="422" y="195" textAnchor="middle" fill="#5a7983" fontSize="13" fontWeight="800" letterSpacing="1">0.95</text>

        <rect x="326" y="137" width="28" height="66" rx="4" fill="#808d9a" stroke="#536170" strokeWidth="1.5" />
        <rect x="331" y="143" width="18" height="15" rx="2" fill="#1f2c39" />
        <circle cx="336" cy="166" r="2.5" fill="#263544" /><circle cx="344" cy="166" r="2.5" fill="#263544" />
        <circle cx="336" cy="175" r="2.5" fill="#263544" /><circle cx="344" cy="175" r="2.5" fill="#263544" />
        <circle cx="336" cy="184" r="2.5" fill="#263544" /><circle cx="344" cy="184" r="2.5" fill="#263544" />
        <path d="M198 218h284v5H198z" fill="#7e8a97" />
        <path d="M205 229h268m-268 5h268m-268 5h268" stroke="#697887" strokeWidth="2" strokeLinecap="round" />
        <path d="M206 228h268" stroke="#e7ebef" strokeWidth="1" />

        <path d="M178 256h324v198H178Z" fill="#aeb8c3" stroke="#657384" strokeWidth="2" />
        <path d="m178 256 49 0-12 198h-48Z" fill="#db2777" />
        <path d="m227 256 14 0-7 198h-19Z" fill="#17212c" />
        <path d="m502 256-49 0 12 198h48Z" fill="#db2777" />
        <path d="m453 256-14 0 7 198h19Z" fill="#17212c" />
        <path d="M241 256h198v198H241Z" fill="url(#dispenser-shell)" stroke="#788593" strokeWidth="2" />
        <path d="M247 263h186v9H247Z" fill="#eef2f5" opacity=".8" />

        <circle cx="340" cy="302" r="31" fill="#f97316" stroke="#ffbf76" strokeWidth="2" />
        <circle cx="340" cy="302" r="25" fill="none" stroke="#ffd19e" strokeWidth="1.5" />
        <path d="M311 296h58v13h-58Z" fill="#1e3a8a" />
        <text x="340" y="305.5" textAnchor="middle" fill="#fff" fontSize="9" fontWeight="900">IndianOil</text>
        <text x="340" y="348" textAnchor="middle" fill="#26384d" fontSize="17" fontWeight="900" letterSpacing=".4">IndianOil</text>

        <path d="M204 363h72v19h-72Z" fill="#25364a" stroke="#677688" strokeWidth="2" />
        <path d="M404 363h72v19h-72Z" fill="#25364a" stroke="#677688" strokeWidth="2" />
        <text x="240" y="377" textAnchor="middle" fill="#fff" fontSize="11" fontWeight="900" letterSpacing="1">XP95</text>
        <text x="440" y="377" textAnchor="middle" fill="#fff" fontSize="11" fontWeight="900" letterSpacing="1">PETROL</text>
        <path d="M205 386h70v56h-70Zm199 0h70v56h-70Z" fill="#8d99a6" stroke="#5d6b7b" strokeWidth="2" />
        <path d="M212 391h56v45h-56Zm199 0h56v45h-56Z" fill="#687888" />
        <path d="M217 396h46v4h-46Zm199 0h46v4h-46Z" fill="#c6ced7" />
        <path d="M215 443h60m129 0h72" stroke="#566575" strokeWidth="5" />
        <path d="M188 453h304" stroke="#6b7988" strokeWidth="5" />
      </g>

      <path d="M190 377c-34 7-42 33-32 58 8 19 25 24 48 4"
        fill="none" stroke="#1e293b" strokeWidth="5" strokeLinecap="round" />
      <path d="M190 377c-34 7-42 33-32 58" fill="none" stroke="#334155" strokeWidth="1.5" strokeLinecap="round" />
      <g transform={nozzleTransform({ x: 238, y: 427, angle: DOCK_ANGLE })}>
        {nozzlePaths()}
      </g>

      <circle cx={HOSE_OUTLET.x} cy={HOSE_OUTLET.y} r="12" fill="#334155" stroke="#94a3b8" strokeWidth="3" />
      <circle cx={HOSE_OUTLET.x} cy={HOSE_OUTLET.y} r="5" fill="#111827" />
      <path ref={activeHoseRef} d={`M ${HOSE_OUTLET.x} ${HOSE_OUTLET.y} C 557 204 552 392 ${DOCK_POINT.x} ${DOCK_POINT.y}`}
        fill="none" stroke="#1e293b" strokeWidth="5" strokeLinecap="round" />
      <g ref={activeNozzleRef} transform={nozzleTransform({ ...DOCK_POINT, angle: DOCK_ANGLE })}>
        {nozzlePaths()}
      </g>
      <path d="M189 447h305" stroke="#e5e9ef" strokeOpacity=".7" strokeWidth="2" />
    </svg>
  )
}
