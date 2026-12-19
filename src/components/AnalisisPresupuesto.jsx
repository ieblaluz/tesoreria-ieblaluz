import { useEffect, useMemo, useState } from 'react'
import { supabase, traerTodo, mensajeError } from '../supabase'
import { Aviso, Campo, Cargando } from './ui'

// Análisis del presupuesto en porcentajes: nunca se muestran importes.
// Los gráficos son SVG propio, sin librerías, para que funcionen también sin conexión.

const COLORES = ['#1F3A5F', '#2B6CB0', '#0F766E', '#B7791F', '#C05621', '#6D4FC2',
  '#2F855A', '#B83280', '#0E7490', '#8B5E1A', '#475467', '#B42318']
const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const pc = (n) => `${n.toFixed(1).replace('.', ',')} %`
const pc0 = (n) => `${Math.round(n)} %`
const suma = (a) => a.reduce((s, x) => s + Number(x || 0), 0)

// ---------- Gráfico de anillo ----------
function Anillo({ datos, onElegir, vacio = 'Sin datos.' }) {
  const [sobre, setSobre] = useState(null)
  const total = suma(datos.map((d) => d.valor))
  if (!total) return <p className="tenue nota">{vacio}</p>

  const R = 54, GROSOR = 26, C = 2 * Math.PI * R
  let acumulado = 0
  const trozos = datos.map((d, i) => {
    const parte = (d.valor / total) * 100
    const t = { ...d, i, parte, largo: (parte / 100) * C, desfase: -(acumulado / 100) * C }
    acumulado += parte
    return t
  })
  const activo = sobre != null ? trozos.find((t) => t.i === sobre) : null

  return (
    <div className="grafico-anillo">
      <svg viewBox="0 0 140 140" role="img" aria-label="Reparto en porcentaje">
        <g transform="rotate(-90 70 70)">
          {trozos.map((t) => (
            <circle key={t.i} cx="70" cy="70" r={R} fill="none"
              stroke={t.color || COLORES[t.i % COLORES.length]}
              strokeWidth={sobre === t.i ? GROSOR + 5 : GROSOR}
              strokeDasharray={`${t.largo} ${C - t.largo}`} strokeDashoffset={t.desfase}
              className={onElegir ? 'trozo clic' : 'trozo'}
              onMouseEnter={() => setSobre(t.i)} onMouseLeave={() => setSobre(null)}
              onClick={() => onElegir?.(t)} />
          ))}
        </g>
        <text x="70" y="66" className="anillo-cifra">{activo ? pc0(activo.parte) : trozos.length}</text>
        <text x="70" y="82" className="anillo-pie">{activo ? '' : trozos.length === 1 ? 'partida' : 'partidas'}</text>
      </svg>
      <ul className="leyenda">
        {trozos.map((t) => (
          <li key={t.i} className={sobre === t.i ? 'sel' : ''}
            onMouseEnter={() => setSobre(t.i)} onMouseLeave={() => setSobre(null)}
            onClick={() => onElegir?.(t)} style={onElegir ? { cursor: 'pointer' } : undefined}>
            <span className="punto" style={{ background: t.color || COLORES[t.i % COLORES.length] }} />
            <span className="leyenda-nombre">{t.nombre}</span>
            <b>{pc(t.parte)}</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---------- Medidor de ejecución ----------
function Medidor({ ejecutado, ritmo, titulo, anual = true }) {
  const R = 54, C = Math.PI * R // media circunferencia
  const tope = Math.min(ejecutado, 100)
  const color = ejecutado > 100 ? '#B42318' : ejecutado >= 80 ? '#B7791F' : '#2F855A'
  const ang = (ritmo / 100) * 180 - 180
  const rad = (ang * Math.PI) / 180
  return (
    <div className="medidor">
      <svg viewBox="0 0 140 84" role="img" aria-label={titulo}>
        <path d="M16 70 A54 54 0 0 1 124 70" fill="none" stroke="#E4E7EC" strokeWidth="16" strokeLinecap="round" />
        <path d="M16 70 A54 54 0 0 1 124 70" fill="none" stroke={color} strokeWidth="16" strokeLinecap="round"
          strokeDasharray={`${(tope / 100) * C} ${C}`} />
        {anual && <line x1={70 + 44 * Math.cos(rad)} y1={70 + 44 * Math.sin(rad)}
          x2={70 + 62 * Math.cos(rad)} y2={70 + 62 * Math.sin(rad)}
          stroke="#101828" strokeWidth="2.5" strokeLinecap="round" />}
        <text x="70" y="62" className="medidor-cifra" style={{ fill: color }}>{pc0(ejecutado)}</text>
      </svg>
      <p className="tenue nota medidor-nota">
        {titulo}
        {anual && <>{' '}· el año va por el <b>{pc0(ritmo)}</b><br />
          {ejecutado > ritmo + 5 ? 'Vas por delante de lo previsto.'
            : ejecutado < ritmo - 5 ? 'Vas por debajo de lo previsto.' : 'Vas al ritmo previsto.'}</>}
      </p>
    </div>
  )
}

// ---------- Gráfico de líneas: % ejecutado acumulado mes a mes ----------
function Lineas({ serie, ritmoMes }) {
  const A = 320, L = 150, M = { arr: 10, der: 8, ab: 22, izq: 30 }
  const x = (i) => M.izq + (i * (A - M.izq - M.der)) / 11
  const tope = Math.max(100, ...serie)
  const y = (v) => M.arr + (1 - v / tope) * (L - M.arr - M.ab)
  const camino = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join(' ')
  const ideal = MESES.map((_, i) => ((i + 1) / 12) * 100)

  return (
    <div className="grafico-lineas">
      <svg viewBox={`0 0 ${A} ${L}`} role="img" aria-label="Porcentaje ejecutado acumulado por mes">
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={M.izq} y1={y(v)} x2={A - M.der} y2={y(v)} stroke="#E4E7EC" strokeWidth="1" />
            <text x={M.izq - 6} y={y(v) + 3.5} className="eje">{v}%</text>
          </g>
        ))}
        {tope > 100 && <line x1={M.izq} y1={y(100)} x2={A - M.der} y2={y(100)} stroke="#B42318" strokeWidth="1.2" strokeDasharray="4 3" />}
        <path d={camino(ideal)} fill="none" stroke="#98A2B3" strokeWidth="1.6" strokeDasharray="5 4" />
        <path d={camino(serie)} fill="none" stroke="#1F3A5F" strokeWidth="2.4" strokeLinejoin="round" />
        {serie.map((v, i) => i <= ritmoMes && (
          <circle key={i} cx={x(i)} cy={y(v)} r="3" fill="#1F3A5F">
            <title>{`${MESES[i]}: ${pc(v)}`}</title>
          </circle>
        ))}
        {MESES.map((m, i) => <text key={m} x={x(i)} y={L - 6} className="eje eje-x">{m}</text>)}
      </svg>
      <p className="tenue nota">
        <span className="muestra muestra-llena" /> Ejecutado acumulado
        <span className="muestra muestra-raya" /> Ritmo teórico del año
      </p>
    </div>
  )
}

// ---------- Vista principal ----------
export default function AnalisisPresupuesto({ filas, anio, plan, todos = false, tipoAgregado = null }) {
  const [gastos, setGastos] = useState(null)
  const [error, setError] = useState('')
  const [cuenta, setCuenta] = useState('')   // nro de cuenta elegida, '' = todo
  const [sub, setSub] = useState('')         // id de subcuenta elegida

  useEffect(() => {
    setGastos(null); setError('')
    if (!todos && !plan?.id) return setGastos([])
    // Solo lo realmente pagado, y solo lo imputado a algún presupuesto
    traerTodo(() => {
      let q = supabase.from('v_gastos').select('subcuenta_id,mes,monto,nro_cuenta,plan_id').not('fecha_pago', 'is', null)
      if (!todos) q = q.eq('plan_id', plan.id)
      else if (tipoAgregado) q = q.eq('plan_tipo', tipoAgregado)
      else q = q.not('plan_id', 'is', null)
      return q.order('id')
    }).then(setGastos).catch((e) => setError(mensajeError(e)))
  }, [plan?.id, todos, tipoAgregado])

  const cuentas = useMemo(() => {
    const m = new Map()
    for (const f of filas) {
      const c = m.get(f.nro_cuenta) || { nro: f.nro_cuenta, nombre: f.ministerio, monto: 0, ejecutado: 0, subs: [] }
      c.monto += Number(f.monto); c.ejecutado += Number(f.ejecutado); c.subs.push(f)
      m.set(f.nro_cuenta, c)
    }
    return [...m.values()].sort((a, b) => b.monto - a.monto)
  }, [filas])

  const cuentaSel = cuentas.find((c) => String(c.nro) === String(cuenta)) || null
  const subSel = cuentaSel?.subs.find((s) => s.subcuenta_id === sub) || null

  // Ámbito activo: una subcuenta, un ministerio o todo
  const ambito = subSel
    ? { nombre: `${subSel.nro_subcuenta} · ${subSel.subcuenta}`, monto: Number(subSel.monto), ejecutado: Number(subSel.ejecutado), ids: [subSel.subcuenta_id] }
    : cuentaSel
      ? { nombre: `${cuentaSel.nro} · ${cuentaSel.nombre}`, monto: cuentaSel.monto, ejecutado: cuentaSel.ejecutado, ids: cuentaSel.subs.map((s) => s.subcuenta_id) }
      : { nombre: todos ? (tipoAgregado === 'ordinario' ? 'Todos los ordinarios'
            : tipoAgregado === 'extraordinario' ? 'Todos los extraordinarios' : 'Todos los presupuestos')
          : plan ? (plan.tipo === 'ordinario' ? `Ordinario ${plan.anio}` : plan.nombre) : 'Todo el presupuesto', monto: suma(filas.map((f) => f.monto)), ejecutado: suma(filas.map((f) => f.ejecutado)), ids: filas.map((f) => f.subcuenta_id) }

  const ejecutadoPc = ambito.monto > 0 ? (ambito.ejecutado / ambito.monto) * 100 : 0

  // Ritmo del año: si el año ya terminó, 100 %; si aún no ha empezado, 0 %
  const hoyD = new Date()
  const anual = !todos && plan?.tipo === 'ordinario'
  const ritmo = !anual ? 100 : anio < hoyD.getFullYear() ? 100 : anio > hoyD.getFullYear() ? 0
    : ((hoyD - new Date(anio, 0, 1)) / (new Date(anio + 1, 0, 1) - new Date(anio, 0, 1))) * 100
  const mesActual = anio === hoyD.getFullYear() ? hoyD.getMonth() : 11

  // Reparto: subcuentas si hay ministerio elegido, ministerios si no
  // Viendo todos los presupuestos, el primer reparto es por plan: dice cuánto pesa cada uno
  const porPlan = todos && !cuentaSel && !subSel
  const agruparPlan = (campo) => {
    const m = new Map()
    for (const f of filas) {
      const k = f.plan || '—'
      m.set(k, (m.get(k) || 0) + Number(f[campo] || 0))
    }
    return [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
      .map(([nombre, valor]) => ({ nombre, valor }))
  }

  const trozosPresupuesto = porPlan ? agruparPlan('monto') : subSel ? [] : cuentaSel
    ? cuentaSel.subs.filter((s) => Number(s.monto) > 0).sort((a, b) => b.monto - a.monto)
      .map((s) => ({ nombre: `${s.nro_subcuenta} · ${s.subcuenta}`, valor: Number(s.monto), id: s.subcuenta_id }))
    : cuentas.filter((c) => c.monto > 0).map((c) => ({ nombre: `${c.nro} · ${c.nombre}`, valor: c.monto, nro: c.nro }))

  const trozosGasto = porPlan ? agruparPlan('ejecutado') : subSel ? [] : cuentaSel
    ? cuentaSel.subs.filter((s) => Number(s.ejecutado) > 0).sort((a, b) => b.ejecutado - a.ejecutado)
      .map((s) => ({ nombre: `${s.nro_subcuenta} · ${s.subcuenta}`, valor: Number(s.ejecutado), id: s.subcuenta_id }))
    : cuentas.filter((c) => c.ejecutado > 0).sort((a, b) => b.ejecutado - a.ejecutado)
      .map((c) => ({ nombre: `${c.nro} · ${c.nombre}`, valor: c.ejecutado, nro: c.nro }))

  // Serie mensual acumulada, en % sobre lo presupuestado del ámbito
  const serie = useMemo(() => {
    if (!gastos || !ambito.monto) return Array(12).fill(0)
    const dentro = new Set(ambito.ids)
    const porMes = Array(12).fill(0)
    for (const g of gastos) if (dentro.has(g.subcuenta_id)) porMes[g.mes - 1] += Number(g.monto)
    let acc = 0
    return porMes.map((v) => { acc += v; return (acc / ambito.monto) * 100 })
  }, [gastos, ambito.ids, ambito.monto]) // eslint-disable-line

  // Conteos (partidas, no importes)
  const dentro = new Set(ambito.ids)
  const consideradas = filas.filter((f) => dentro.has(f.subcuenta_id) && Number(f.monto) > 0)
  const estado = (f) => {
    const p = (Number(f.ejecutado) / Number(f.monto)) * 100
    return p > 100 ? 'excedida' : p >= 80 ? 'aviso' : p === 0 ? 'sin' : 'bien'
  }
  const cuenta_ = (e) => consideradas.filter((f) => estado(f) === e).length

  function elegirTrozo(t) {
    if (t.nro != null) { setCuenta(String(t.nro)); setSub('') }
    else if (t.id) setSub(t.id)
  }

  if (!filas.length) return <p className="vacio">Este plan no tiene partidas todavía.</p>

  return (
    <div className="analisis-pres">
      <div className="filtros">
        <Campo etiqueta="Ministerio">
          <select value={cuenta} onChange={(e) => { setCuenta(e.target.value); setSub('') }}>
            <option value="">Todo el presupuesto</option>
            {cuentas.map((c) => <option key={c.nro} value={c.nro}>{c.nro} · {c.nombre}</option>)}
          </select>
        </Campo>
        {cuentaSel && (
          <Campo etiqueta="Subcuenta">
            <select value={sub} onChange={(e) => setSub(e.target.value)}>
              <option value="">Todas las del ministerio</option>
              {cuentaSel.subs.map((s) => <option key={s.subcuenta_id} value={s.subcuenta_id}>{s.nro_subcuenta} · {s.subcuenta}</option>)}
            </select>
          </Campo>
        )}
        {(cuenta || sub) && (
          <div className="campo-check">
            <button type="button" className="btn btn-suave" onClick={() => { setCuenta(''); setSub('') }}>Ver todo</button>
          </div>
        )}
      </div>

      <Aviso onCerrar={() => setError('')}>{error}</Aviso>
      <p className="tenue nota">Viendo: <b>{ambito.nombre}</b>. Este apartado solo muestra porcentajes.</p>

      <div className="analisis-rejilla">
        <section className="panel tarjeta-grafico">
          <h2>Ejecución</h2>
          <Medidor ejecutado={ejecutadoPc} ritmo={ritmo} anual={anual} titulo="Del presupuesto consumido" />
          <ul className="conteos">
            <li><b>{cuenta_('excedida')}</b><span>excedidas</span></li>
            <li><b>{cuenta_('aviso')}</b><span>por encima del 80 %</span></li>
            <li><b>{cuenta_('sin')}</b><span>sin estrenar</span></li>
            <li><b>{consideradas.length}</b><span>partidas</span></li>
          </ul>
        </section>

        {anual && (
          <section className="panel tarjeta-grafico">
            <h2>Evolución del año</h2>
            {!gastos ? <Cargando /> : <Lineas serie={serie} ritmoMes={mesActual} />}
          </section>
        )}

        {!subSel && (
          <>
            <section className="panel tarjeta-grafico">
              <h2>Reparto del presupuesto</h2>
              <p className="tenue nota">Qué parte del total previsto se lleva cada {porPlan ? 'presupuesto' : cuentaSel ? 'subcuenta' : 'ministerio'}.</p>
              <Anillo datos={trozosPresupuesto} onElegir={porPlan ? undefined : elegirTrozo} vacio="No hay importes presupuestados." />
            </section>

            <section className="panel tarjeta-grafico">
              <h2>Reparto del gasto</h2>
              <p className="tenue nota">Dónde ha ido realmente el gasto{anual ? ` de ${anio}` : ''}.</p>
              <Anillo datos={trozosGasto} onElegir={porPlan ? undefined : elegirTrozo} vacio="Todavía no hay gastos registrados." />
            </section>
          </>
        )}
      </div>
    </div>
  )
}
