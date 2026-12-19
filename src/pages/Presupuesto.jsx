import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, dinero, aNumero, fmtFecha, mensajeError } from '../supabase'
import { Aviso, Campo, Modal, Cargando, InputMonto, fmtMonto } from '../components/ui'
import useConfirmar from '../components/Confirmar'
import AnalisisPresupuesto from '../components/AnalisisPresupuesto'

// Redondeo del importe resultante tras aplicar el porcentaje
const REDONDEOS = [
  { id: 'centimo', etiqueta: 'Al céntimo', paso: 0.01 },
  { id: 'euro', etiqueta: 'Al euro', paso: 1 },
  { id: 'cinco', etiqueta: 'A 5 €', paso: 5 },
  { id: 'diez', etiqueta: 'A 10 €', paso: 10 },
]
const suma = (a) => a.reduce((t, x) => t + Number(x || 0), 0)
const redondear = (n, id) => {
  const paso = REDONDEOS.find((r) => r.id === id)?.paso || 0.01
  return Math.round(n / paso) * paso
}

// Barra de avance: lo pagado en color y, a continuación, lo pendiente de pago en trama
function Barra({ monto, ejecutado, pendiente }) {
  const trozo = (v) => (monto > 0 ? Math.max(0, Math.min(100, (v / monto) * 100)) : v > 0 ? 100 : 0)
  const pag = trozo(ejecutado)
  const pen = Math.min(100 - pag, trozo(pendiente))
  return (
    <span className={'avance' + (monto - ejecutado < 0 ? ' excedido' : '')}>
      <span style={{ width: `${pag}%` }} />
      {pen > 0 && <span className="avance-pendiente" style={{ width: `${pen}%` }} />}
    </span>
  )
}

export default function Presupuesto() {
  const anioActual = new Date().getFullYear()
  const [planes, setPlanes] = useState([])
  const [planId, setPlanId] = useState('')
  const [gestionPlanes, setGestionPlanes] = useState(null)
  const [filas, setFilas] = useState(null)
  const [subcuentas, setSubcuentas] = useState([])
  const [editando, setEditando] = useState(null)
  const [copia, setCopia] = useState(null)
  const [vista, setVista] = useState('partidas')
  const [fuera, setFuera] = useState([])      // gastos en subcuentas sin partida este año
  const [verFuera, setVerFuera] = useState(false)
  const [sel, setSel] = useState(null) // null = sin seleccionar · Set de ids cuando está activo
  const [msg, setMsg] = useState(null)
  const [confirmar, dialogo] = useConfirmar()
  // Vistas conjuntas: todos, solo ordinarios o solo extraordinarios
  const AGREGADOS = { todos: null, ordinarios: 'ordinario', extraordinarios: 'extraordinario' }
  const todos = planId in AGREGADOS
  const tipoAgregado = todos ? AGREGADOS[planId] : null
  const plan = todos ? null : (planes.find((p) => p.id === planId) || null)
  const nombrePlan = planId === 'todos' ? 'Todos los presupuestos'
    : planId === 'ordinarios' ? 'Todos los ordinarios'
    : planId === 'extraordinarios' ? 'Todos los extraordinarios'
    : plan ? (plan.tipo === 'ordinario' ? `Ordinario ${plan.anio}` : plan.nombre) : ''
  const anio = plan?.anio || Number(String(plan?.fecha_aprobacion || '').slice(0, 4)) || anioActual

  // Planes: el ordinario de cada año y los extraordinarios (obras aprobadas aparte)
  const cargarPlanes = useCallback(async () => {
    const { data } = await supabase.from('v_planes').select('*')
      .order('tipo').order('anio', { ascending: false }).order('nombre')
    const lista = data || []
    setPlanes(lista)
    setPlanId((actual) => (lista.some((p) => p.id === actual) ? actual
      : (lista.find((p) => p.tipo === 'ordinario' && p.anio === anioActual) || lista[0])?.id || ''))
    return lista
  }, [anioActual])

  const cargar = useCallback(async () => {
    if (!planId) return setFilas([])
    let q = supabase.from('v_presupuesto').select('*')
    if (planId === 'ordinarios') q = q.eq('plan_tipo', 'ordinario')
    else if (planId === 'extraordinarios') q = q.eq('plan_tipo', 'extraordinario')
    else if (planId !== 'todos') q = q.eq('plan_id', planId)
    const { data, error } = await q.order('plan_tipo').order('plan').order('nro_cuenta').order('nro_subcuenta')
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setFilas(data || [])
    // Gastos que no consumen ningún presupuesto (sin plan asignado)
    const { data: sinPres } = await supabase.from('v_gastos_sin_presupuesto').select('*')
    setFuera(sinPres || [])
  }, [planId])

  useEffect(() => {
    cargarPlanes()
    supabase.from('subcuentas').select('id,nro,nombre,activo,cuentas(nro,ministerio)').order('nro')
      .then(({ data }) => setSubcuentas(data || []))
  }, [cargarPlanes])
  useEffect(() => { cargar() }, [cargar])

  // Con un plan elegido se agrupa por ministerio; viendo todos, primero por plan
  const grupos = useMemo(() => {
    const g = []
    for (const f of filas || []) {
      const clave = (f.plan_id || '') + '|' + f.nro_cuenta
      let c = g.find((x) => x.clave === clave)
      if (!c) g.push(c = { clave, plan_id: f.plan_id, plan: f.plan, nro: f.nro_cuenta, nombre: f.ministerio,
        filas: [], monto: 0, ejecutado: 0, pendiente: 0 })
      c.filas.push(f); c.monto += Number(f.monto); c.ejecutado += Number(f.ejecutado); c.pendiente += Number(f.pendiente || 0)
    }
    return g
  }, [filas])
  const tot = grupos.reduce((a, c) => ({ monto: a.monto + c.monto, ejecutado: a.ejecutado + c.ejecutado, pendiente: a.pendiente + c.pendiente }),
    { monto: 0, ejecutado: 0, pendiente: 0 })

  async function guardar(e) {
    e.preventDefault()
    const m = aNumero(editando.monto)
    if (!editando.subcuenta_id) return setMsg({ t: 'error', m: 'Elige la subcuenta.' })
    if (!(m >= 0)) return setMsg({ t: 'error', m: 'Escribe un monto válido.' })
    const sub = subcuentas.find((x) => x.id === editando.subcuenta_id)
    const r = await confirmar({ titulo: '¿Guardar la partida?', textoSi: 'Sí, guardar', pin: true,
      mensaje: <>{nombrePlan}, <b>{sub?.nro} · {sub?.nombre}</b>: <b>{dinero(m)}</b>.</> })
    if (!r) return
    const { error } = await supabase.rpc('presupuesto_guardar', {
      p_pin: r.pin, p_id: editando.id || null, p_plan: planId, p_subcuenta: editando.subcuenta_id,
      p_monto: Math.round(m * 100) / 100, p_comentario: editando.comentario?.trim() || null })
    if (error) return setMsg({ t: 'error', m: error.code === '23505' ? 'Esa subcuenta ya tiene presupuesto en este año.' : mensajeError(error) })
    setEditando(null); cargar(); cargarPlanes()
  }

  async function borrar() {
    const r = await confirmar({ titulo: '¿Quitar la partida?', textoSi: 'Sí, quitar', peligro: true, pin: true,
      mensaje: <>Se quitará de «{nombrePlan}» la partida de <b>{dinero(aNumero(editando.monto))}</b>. Los gastos registrados no se borran.</> })
    if (!r) return
    const { error } = await supabase.rpc('presupuesto_borrar', { p_pin: r.pin, p_id: editando.id })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setEditando(null); cargar()
  }

  // Abre la ventana de copiar a otro año o de ajustar el año en curso
  function abrirCopia(modo) {
    setMsg(null)
    setCopia({
      modo, destino: modo === 'copiar' ? '' : planId, porcentaje: '', redondeo: 'centimo',
      lineas: (filas || []).map((f) => ({
        subcuenta_id: f.subcuenta_id, etiqueta: `${f.nro_subcuenta} · ${f.subcuenta}`,
        ministerio: `${f.nro_cuenta} · ${f.ministerio}`, base: Number(f.monto),
        monto: fmtMonto(f.monto), incluir: true,
      })),
      existentes: new Set(), cargando: modo === 'copiar',
    })
  }

  const usadas = new Set((filas || []).map((f) => f.subcuenta_id))
  const pct = (e, m) => (m > 0 ? Math.min(100, (e / m) * 100) : e > 0 ? 100 : 0)

  // ---- Selección por lotes para quitar varias partidas de una vez ----
  const seleccionando = sel !== null
  const marcada = (id) => !!sel?.has(id)
  const alternar = (ids, poner) => setSel((p) => {
    const s = new Set(p)
    ids.forEach((id) => (poner ? s.add(id) : s.delete(id)))
    return s
  })
  const idsTodos = (filas || []).map((f) => f.id)
  const seleccionadas = (filas || []).filter((f) => marcada(f.id))
  const totalSel = seleccionadas.reduce((s, f) => s + Number(f.monto), 0)
  const conGasto = seleccionadas.filter((f) => Number(f.ejecutado) > 0).length

  // Crea una partida con importe 0 para cada subcuenta que tiene gastos pero no presupuesto
  async function crearPartidasFuera() {
    const r = await confirmar({
      titulo: `¿Crear ${fuera.length} ${fuera.length === 1 ? 'partida' : 'partidas'} con 0 €?`,
      textoSi: 'Sí, crearlas', pin: true,
      mensaje: <>Se añadirán a «{nombrePlan}» con importe <b>0,00 €</b>, y sus gastos se imputarán a ese plan.
        Luego puedes ponerles el importe que corresponda.</>,
    })
    if (!r) return
    const { data, error } = await supabase.rpc('presupuesto_aplicar', {
      p_pin: r.pin, p_plan: planId, p_solo_nuevas: true,
      p_lineas: fuera.map((x) => ({ subcuenta_id: x.subcuenta_id, monto: 0 })),
    })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    const { data: nGastos, error: e2 } = await supabase.rpc('gastos_asignar_plan', {
      p_pin: r.pin, p_plan: planId, p_subcuentas: fuera.map((x) => x.subcuenta_id) })
    if (e2) return setMsg({ t: 'error', m: mensajeError(e2) })
    setVerFuera(false)
    setMsg({ t: 'ok', m: `Se crearon ${data} partidas y se imputaron ${nGastos} gastos a «${nombrePlan}».` })
    cargar(); cargarPlanes()
  }

  // Imputa al plan activo todos los gastos de una subcuenta que estaban sin presupuesto
  async function imputarSubcuenta(x) {
    const r = await confirmar({
      titulo: `¿Imputar a «${nombrePlan}»?`, textoSi: 'Sí, imputar', pin: true,
      mensaje: <>Los <b>{x.n_gastos}</b> gastos de <b>{x.nro_subcuenta} · {x.subcuenta}</b> ({dinero(x.total)}) pasarán
        a consumir el presupuesto de este plan. Si la subcuenta no tiene partida aquí, añádela después.</>,
    })
    if (!r) return
    const { data, error } = await supabase.rpc('gastos_asignar_plan', {
      p_pin: r.pin, p_plan: planId, p_subcuentas: [x.subcuenta_id] })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setMsg({ t: 'ok', m: `${data} gastos imputados a «${nombrePlan}».` })
    cargar()
  }

  async function borrarLote() {
    if (!seleccionadas.length) return
    const r = await confirmar({
      titulo: `¿Quitar ${seleccionadas.length} ${seleccionadas.length === 1 ? 'partida' : 'partidas'}?`,
      textoSi: 'Sí, quitar', peligro: true, pin: true,
      mensaje: <>Se quitarán de «{nombrePlan}» por un total de <b>{dinero(totalSel)}</b>.
        {conGasto > 0 && <> {conGasto} {conGasto === 1 ? 'tiene' : 'tienen'} gastos registrados; esos gastos <b>no se borran</b>.</>}</>,
    })
    if (!r) return
    const { data, error } = await supabase.rpc('presupuesto_borrar_lote', {
      p_pin: r.pin, p_ids: seleccionadas.map((f) => f.id) })
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setSel(null); setMsg({ t: 'ok', m: `Se quitaron ${data} partidas de ${nombrePlan}.` })
    cargar(); cargarPlanes()
  }

  return (
    <section className="pagina con-tabla">
      <div className="titulo-accion">
        <h1>Presupuesto</h1>
        <select className="selector-plan" value={planId} onChange={(e) => { setPlanId(e.target.value); setSel(null) }} aria-label="Plan de presupuesto">
          <option value="todos">Todos los presupuestos</option>
          <option value="ordinarios">Todos los ordinarios</option>
          <option value="extraordinarios">Todos los extraordinarios</option>
          <optgroup label="Ordinario">
            {planes.filter((p) => p.tipo === 'ordinario').map((p) => <option key={p.id} value={p.id}>Ordinario {p.anio}</option>)}
          </optgroup>
          <optgroup label="Extraordinarios">
            {planes.filter((p) => p.tipo === 'extraordinario').map((p) =>
              <option key={p.id} value={p.id}>{p.nombre}{p.cerrado ? ' (cerrado)' : ''}</option>)}
          </optgroup>
        </select>
        <button className="btn btn-suave" onClick={() => setGestionPlanes({})}>Planes…</button>
        <span className="espacio" />
        <div className="pestanas pestanas-compactas" role="tablist">
          {[['partidas', 'Partidas'], ['analisis', 'Análisis']].map(([id, t]) => (
            <button key={id} role="tab" aria-selected={vista === id} className={vista === id ? 'sel' : ''}
              onClick={() => { setVista(id); setSel(null) }}>{t}</button>
          ))}
        </div>
        {vista === 'analisis' ? null : seleccionando ? (
          <>
            <button className="btn btn-suave" onClick={() => setSel(null)}>Cancelar selección</button>
            <button className="btn btn-peligro" onClick={borrarLote} disabled={!seleccionadas.length}>
              Quitar {seleccionadas.length || ''} {seleccionadas.length === 1 ? 'partida' : 'partidas'}
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-suave" onClick={() => setSel(new Set())} disabled={!filas?.length}>Seleccionar</button>
            <button className="btn btn-suave" onClick={() => abrirCopia('ajustar')} disabled={!filas?.length || todos}>Ajustar %</button>
            <button className="btn btn-suave" onClick={() => abrirCopia('copiar')} disabled={!filas?.length || todos}>Copiar a otro plan</button>
            <button className="btn btn-primario" disabled={todos}
              onClick={() => setEditando({ subcuenta_id: '', monto: '', comentario: '' })}>Añadir partida</button>
          </>
        )}
      </div>
      {seleccionando && (
        <p className="tenue nota">
          Marca las partidas que quieras quitar. La casilla de un ministerio marca todas sus subcuentas.
          {seleccionadas.length > 0 && <> Seleccionadas: <b>{seleccionadas.length}</b> · <b>{dinero(totalSel)}</b>.</>}
        </p>
      )}
      <Aviso tipo={msg?.t} onCerrar={() => setMsg(null)}>{msg?.m}</Aviso>

      {todos && vista === 'partidas' && (
        <p className="tenue nota">Vista conjunta ({nombrePlan.toLowerCase()}). Para añadir, ajustar o copiar partidas, elige antes un presupuesto concreto.</p>
      )}

      {vista === 'partidas' && !todos && fuera.length > 0 && (
        <div className="aviso-fuera">
          <div className="aviso-fuera-cab">
            <span className="confirmacion-icono" aria-hidden="true">!</span>
            <p>
              Hay <b>{fuera.length}</b> {fuera.length === 1 ? 'subcuenta' : 'subcuentas'} con gastos que no se imputan a ningún
              presupuesto, por un total de <b>{dinero(suma(fuera.map((x) => x.total)))}</b>. Esos gastos no se controlan aquí.
            </p>
            <span className="espacio" />
            <button className="btn-texto" onClick={() => setVerFuera(!verFuera)}>{verFuera ? 'Ocultar' : 'Ver cuáles'}</button>
            <button className="btn btn-suave" onClick={crearPartidasFuera}>Crear sus partidas con 0 €</button>
          </div>
          {verFuera && (
            <div className="tabla-envoltura">
              <table className="tabla">
                <thead><tr><th>Subcuenta</th><th>Ministerio</th><th className="num">Gastos</th><th className="num">Total</th><th /></tr></thead>
                <tbody>
                  {fuera.map((x) => (
                    <tr key={x.subcuenta_id}>
                      <td>{x.nro_subcuenta} · {x.subcuenta}</td>
                      <td className="tenue">{x.nro_cuenta} · {x.ministerio}</td>
                      <td className="num">{x.n_gastos}</td>
                      <td className="num">{dinero(x.total)}</td>
                      <td className="acciones">
                        <button className="btn-texto" onClick={() => setEditando({ subcuenta_id: x.subcuenta_id, monto: '', comentario: '' })}>
                          Añadir partida
                        </button>
                        <button className="btn-texto" onClick={() => imputarSubcuenta(x)}>Imputar a este plan</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {vista === 'analisis' ? (
        !filas ? <Cargando /> : <AnalisisPresupuesto filas={filas} anio={anio} plan={plan} todos={todos} tipoAgregado={tipoAgregado} />
      ) : (<>

      {!filas ? <Cargando /> : filas.length === 0 ? (
        <p className="vacio">{todos ? 'No hay ningún presupuesto con partidas en esta vista.' : `«${nombrePlan}» no tiene partidas todavía.`} Añádelas o copia las de otro plan.</p>
      ) : (
        <div className="tabla-envoltura">
          <table className="tabla presupuesto">
            <thead><tr>
              {seleccionando && (
                <th className="col-check">
                  <input type="checkbox" aria-label="Seleccionar todas"
                    checked={!!filas.length && seleccionadas.length === filas.length}
                    onChange={(e) => alternar(idsTodos, e.target.checked)} />
                </th>
              )}
              <th>Subcuenta</th><th className="num">Presupuestado</th><th className="num">Pagado</th><th className="num">Pendiente</th><th className="num">Diferencia</th><th className="col-avance">Avance</th>
            </tr></thead>
            {grupos.map((c, i) => (
              <tbody key={c.clave}>
                {todos && c.plan_id !== grupos[i - 1]?.plan_id && (
                  <tr className="fila-plan">
                    <td colSpan={seleccionando ? 7 : 6}>{c.plan}</td>
                  </tr>
                )}
                <tr className="fila-cuenta">
                  {seleccionando && (
                    <td className="col-check">
                      <input type="checkbox" aria-label={`Seleccionar ${c.nombre}`}
                        checked={c.filas.every((f) => marcada(f.id))}
                        onChange={(e) => alternar(c.filas.map((f) => f.id), e.target.checked)} />
                    </td>
                  )}
                  <td>{c.nro} · {c.nombre}</td><td className="num">{dinero(c.monto)}</td>
                  <td className="num">{dinero(c.ejecutado)}</td>
                  <td className={'num' + (c.pendiente ? ' pend' : '')}>{c.pendiente ? dinero(c.pendiente) : '–'}</td>
                  <td className={'num' + (c.monto - c.ejecutado < 0 ? ' neg' : '')}>{dinero(c.monto - c.ejecutado)}</td>
                  <td className="col-avance"><Barra monto={c.monto} ejecutado={c.ejecutado} pendiente={c.pendiente} /></td>
                </tr>
                {c.filas.map((f) => (
                  <tr key={f.id} className={'clic' + (marcada(f.id) ? ' fila-marcada' : '')}
                    onClick={() => (seleccionando
                      ? alternar([f.id], !marcada(f.id))
                      : setEditando({ id: f.id, subcuenta_id: f.subcuenta_id, monto: fmtMonto(f.monto), comentario: f.comentario || '' }))}>
                    {seleccionando && (
                      <td className="col-check">
                        <input type="checkbox" checked={marcada(f.id)} readOnly tabIndex={-1}
                          aria-label={`Seleccionar ${f.subcuenta}`} />
                      </td>
                    )}
                    <td className="sangria">{f.nro_subcuenta} · {f.subcuenta}</td>
                    <td className="num">{dinero(f.monto)}</td><td className="num">{dinero(f.ejecutado)}</td>
                    <td className={'num' + (Number(f.pendiente) ? ' pend' : '')}>{Number(f.pendiente) ? dinero(f.pendiente) : '–'}</td>
                    <td className={'num' + (Number(f.diferencia) < 0 ? ' neg' : '')}>{dinero(f.diferencia)}</td>
                    <td className="col-avance"><Barra monto={Number(f.monto)} ejecutado={Number(f.ejecutado)} pendiente={Number(f.pendiente || 0)} /></td>
                  </tr>
                ))}
              </tbody>
            ))}
            <tfoot><tr>{seleccionando && <td className="col-check" />}<td>Total</td><td className="num">{dinero(tot.monto)}</td><td className="num">{dinero(tot.ejecutado)}</td><td className={'num' + (tot.pendiente ? ' pend' : '')}>{tot.pendiente ? dinero(tot.pendiente) : '–'}</td>
              <td className="num">{dinero(tot.monto - tot.ejecutado)}</td><td /></tr></tfoot>
          </table>
        </div>
      )}

      </>)}

      {editando && (
        <Modal titulo={(editando.id ? 'Editar partida · ' : 'Nueva partida · ') + nombrePlan} onCerrar={() => setEditando(null)}>
          <form className="formulario" onSubmit={guardar}>
            <Campo etiqueta="Subcuenta" ancho="completo">
              <select required value={editando.subcuenta_id} disabled={!!editando.id}
                onChange={(e) => setEditando({ ...editando, subcuenta_id: e.target.value })}>
                <option value="">Elige…</option>
                {subcuentas.filter((s) => s.id === editando.subcuenta_id || (s.activo && !usadas.has(s.id))).map((s) =>
                  <option key={s.id} value={s.id}>{s.cuentas?.nro} · {s.cuentas?.ministerio} → {s.nro} · {s.nombre}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Monto presupuestado"><InputMonto required value={editando.monto} onChange={(v) => setEditando((p) => ({ ...p, monto: v }))} /></Campo>
            <Campo etiqueta="Comentario"><input value={editando.comentario}
              onChange={(e) => setEditando({ ...editando, comentario: e.target.value })} /></Campo>
            <div className="botonera">
              {editando.id && <button type="button" className="btn btn-peligro" onClick={borrar}>Quitar partida</button>}
              <span className="espacio" />
              <button type="button" className="btn btn-suave" onClick={() => setEditando(null)}>Cancelar</button>
              <button className="btn btn-primario">Guardar partida</button>
            </div>
          </form>
        </Modal>
      )}

      {copia && (
        <VentanaCopia copia={copia} setCopia={setCopia} planId={planId} planes={planes} nombrePlan={nombrePlan} confirmar={confirmar}
          onHecho={async (destino, texto) => {
            setCopia(null); setMsg({ t: 'ok', m: texto })
            await cargarPlanes()
            if (destino !== planId) setPlanId(destino); else cargar()
          }}
          onError={(m) => setMsg({ t: 'error', m })} />
      )}
      {gestionPlanes && (
        <GestionPlanes planes={planes} confirmar={confirmar} onCerrar={() => setGestionPlanes(null)}
          onCambio={async (nuevoId) => { const l = await cargarPlanes(); if (nuevoId && l.some((p) => p.id === nuevoId)) setPlanId(nuevoId) }}
          onError={(m) => setMsg({ t: 'error', m })} onOk={(m) => setMsg({ t: 'ok', m })} />
      )}
      {dialogo}
    </section>
  )
}

// ---------- Crear y editar planes de presupuesto ----------
const planVacio = () => ({ nombre: '', tipo: 'extraordinario', anio: new Date().getFullYear(), fecha_aprobacion: '', comentario: '', cerrado: false })

function GestionPlanes({ planes, confirmar, onCerrar, onCambio, onError, onOk }) {
  const [edit, setEdit] = useState(null)

  async function guardar(e) {
    e.preventDefault()
    const nombre = edit.nombre.trim()
    if (edit.tipo === 'extraordinario' && !nombre) return onError('Ponle nombre al presupuesto extraordinario.')
    const datos = {
      nombre: edit.tipo === 'ordinario' ? `Ordinario ${edit.anio}` : nombre,
      tipo: edit.tipo,
      anio: edit.tipo === 'ordinario' ? Number(edit.anio) : null,
      fecha_aprobacion: edit.fecha_aprobacion || null,
      comentario: edit.comentario?.trim() || null,
      cerrado: !!edit.cerrado,
    }
    const { data, error } = edit.id
      ? await supabase.from('presupuesto_planes').update(datos).eq('id', edit.id).select().single()
      : await supabase.from('presupuesto_planes').insert(datos).select().single()
    if (error) return onError(error.code === '23505' ? 'Ya existe un plan con ese nombre o un ordinario de ese año.' : mensajeError(error))
    setEdit(null); onOk('Plan guardado.'); onCambio(data?.id)
  }

  async function borrar(p) {
    const r = await confirmar({ titulo: `¿Borrar «${p.nombre}»?`, textoSi: 'Sí, borrar', peligro: true, pin: true,
      mensaje: <>Se borrarán sus <b>{p.n_partidas ?? 0}</b> partidas.
        {p.n_gastos > 0 && <> Sus <b>{p.n_gastos}</b> gastos <b>no se borran</b>: quedarán sin presupuesto asignado
          y podrás imputarlos a otro plan.</>}</> })
    if (!r) return
    const { data, error } = await supabase.rpc('plan_borrar', { p_pin: r.pin, p_id: p.id })
    if (error) return onError(mensajeError(error))
    onOk(`Plan borrado${data?.gastos ? `; ${data.gastos} gastos quedaron sin presupuesto` : ''}.`)
    onCambio()
  }

  return (
    <Modal titulo="Planes de presupuesto" onCerrar={onCerrar} ancho="760px">
      {!edit ? (
        <>
          <p className="tenue modal-ayuda">
            El <b>ordinario</b> es el presupuesto aprobado para un año. Los <b>extraordinarios</b> son aprobaciones
            aparte, como una obra, y no se ciñen a un año: duran hasta que los cierras.
          </p>
          <div className="tabla-envoltura">
            <table className="tabla">
              <thead><tr><th>Plan</th><th>Tipo</th><th className="num">Aprobado</th><th>Aprobación</th><th>Estado</th><th /></tr></thead>
              <tbody>
                {planes.map((p) => (
                  <tr key={p.id}>
                    <td>{p.nombre}{p.comentario && <small className="sub">{p.comentario}</small>}</td>
                    <td className="tenue">{p.tipo === 'ordinario' ? `Ordinario ${p.anio}` : 'Extraordinario'}</td>
                    <td className="num">{p.aprobado != null ? dinero(p.aprobado) : '—'}<small className="sub">{p.n_partidas ?? 0} partidas · {p.n_gastos ?? 0} gastos</small></td>
                    <td>{p.fecha_aprobacion ? fmtFecha(p.fecha_aprobacion) : '—'}</td>
                    <td>{p.cerrado ? <span className="etiqueta-pendiente">Cerrado</span> : 'Abierto'}</td>
                    <td className="acciones">
                      <button className="btn-texto" onClick={() => setEdit({ ...p, fecha_aprobacion: p.fecha_aprobacion || '', comentario: p.comentario || '' })}>Editar</button>
                      <button className="btn-texto peligro" onClick={() => borrar(p)}>Borrar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="botonera">
            <span className="espacio" />
            <button className="btn btn-suave" onClick={onCerrar}>Cerrar</button>
            <button className="btn btn-primario" onClick={() => setEdit(planVacio())}>Nuevo plan</button>
          </div>
        </>
      ) : (
        <form className="formulario" onSubmit={guardar}>
          <Campo etiqueta="Tipo">
            <select value={edit.tipo} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, tipo: e.target.value })}>
              <option value="extraordinario">Extraordinario (una obra, una aprobación aparte)</option>
              <option value="ordinario">Ordinario (presupuesto anual)</option>
            </select>
          </Campo>
          {edit.tipo === 'ordinario' ? (
            <Campo etiqueta="Año"><input type="number" min="2000" max="2100" required value={edit.anio}
              onChange={(e) => setEdit({ ...edit, anio: e.target.value })} /></Campo>
          ) : (
            <Campo etiqueta="Nombre" ancho="completo"><input required value={edit.nombre} placeholder="Ej. Obra de la Fachada"
              onChange={(e) => setEdit({ ...edit, nombre: e.target.value })} /></Campo>
          )}
          <Campo etiqueta="Fecha de aprobación"><input type="date" value={edit.fecha_aprobacion}
            onChange={(e) => setEdit({ ...edit, fecha_aprobacion: e.target.value })} /></Campo>
          <Campo etiqueta="Comentario" ancho="completo"><input value={edit.comentario}
            onChange={(e) => setEdit({ ...edit, comentario: e.target.value })} /></Campo>
          {edit.tipo === 'extraordinario' && (
            <label className="check campo-check">
              <input type="checkbox" checked={edit.cerrado} onChange={(e) => setEdit({ ...edit, cerrado: e.target.checked })} />
              Obra terminada (cerrar el plan)
            </label>
          )}
          <div className="botonera">
            <span className="espacio" />
            <button type="button" className="btn btn-suave" onClick={() => setEdit(null)}>Cancelar</button>
            <button className="btn btn-primario">Guardar plan</button>
          </div>
        </form>
      )}
    </Modal>
  )
}

// ---------- Copiar a otro año / ajustar un porcentaje ----------
function VentanaCopia({ copia, setCopia, planId, planes, nombrePlan, confirmar, onHecho, onError }) {
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const esCopia = copia.modo === 'copiar'
  const cambiar = (c) => setCopia((p) => ({ ...p, ...c }))

  // Años a los que se puede copiar: los diez siguientes, los años que ya tienen
  // presupuesto y también los anteriores, por si hay que rellenar un año pasado
  // Planes a los que se puede copiar: cualquiera menos el que se está viendo
  const destinos = useMemo(() => planes.filter((p) => p.id !== planId && !p.cerrado), [planes, planId])
  const nombreDe = (id) => { const p = planes.find((x) => x.id === id); return p ? (p.tipo === 'ordinario' ? `Ordinario ${p.anio}` : p.nombre) : '' }

  // Al copiar, se mira qué subcuentas ya tienen partida en el año destino: esas no se tocan
  useEffect(() => {
    if (!esCopia) return
    let vigente = true
    cambiar({ cargando: true })
    if (!copia.destino) { cambiar({ existentes: new Set(), cargando: false }); return }
    supabase.from('presupuestos').select('subcuenta_id').eq('plan_id', copia.destino).then(({ data }) => {
      if (!vigente) return
      cambiar({ existentes: new Set((data || []).map((x) => x.subcuenta_id)), cargando: false })
    })
    return () => { vigente = false }
  }, [esCopia, copia.destino])

  const aplicable = (l) => !(esCopia && copia.existentes.has(l.subcuenta_id))

  // Aplica el porcentaje a todas las partidas que siguen marcadas
  function aplicarPorcentaje() {
    const p = aNumero(copia.porcentaje)
    if (!Number.isFinite(p)) return setError('Escribe un porcentaje válido.')
    setError('')
    cambiar({
      lineas: copia.lineas.map((l) => (l.incluir && aplicable(l)
        ? { ...l, monto: fmtMonto(Math.max(0, redondear(l.base * (1 + p / 100), copia.redondeo))) }
        : l)),
    })
  }

  function cambiarLinea(id, c) {
    cambiar({ lineas: copia.lineas.map((l) => (l.subcuenta_id === id ? { ...l, ...c } : l)) })
  }

  const activas = copia.lineas.filter((l) => l.incluir && aplicable(l))
  const totalBase = activas.reduce((s, l) => s + l.base, 0)
  const totalNuevo = activas.reduce((s, l) => s + (aNumero(l.monto) || 0), 0)
  const diferencia = totalNuevo - totalBase
  const yaExisten = copia.lineas.filter((l) => !aplicable(l)).length

  async function guardarTodo() {
    if (esCopia && !copia.destino) return setError('Elige el plan destino.')
    if (!activas.length) return setError('No hay ninguna partida marcada.')
    const malas = activas.filter((l) => !(aNumero(l.monto) >= 0))
    if (malas.length) return setError(`Revisa el importe de «${malas[0].etiqueta}».`)
    setError('')
    const r = await confirmar({
      titulo: esCopia ? `¿Copiar a «${nombreDe(copia.destino)}»?` : `¿Ajustar «${nombrePlan}»?`,
      textoSi: esCopia ? 'Sí, copiar' : 'Sí, ajustar', pin: true,
      mensaje: esCopia
        ? <>Se crearán <b>{activas.length}</b> partidas en <b>{nombreDe(copia.destino)}</b> por un total de <b>{dinero(totalNuevo)}</b>.{yaExisten > 0 && <> Las {yaExisten} que ya existen allí no se tocan.</>}</>
        : <>Se actualizarán <b>{activas.length}</b> partidas de <b>{nombrePlan}</b>. El total pasa de <b>{dinero(totalBase)}</b> a <b>{dinero(totalNuevo)}</b>.</>,
    })
    if (!r) return
    setGuardando(true)
    const { data, error: e } = await supabase.rpc('presupuesto_aplicar', {
      p_pin: r.pin, p_plan: copia.destino, p_solo_nuevas: esCopia,
      p_lineas: activas.map((l) => ({ subcuenta_id: l.subcuenta_id, monto: Math.round(aNumero(l.monto) * 100) / 100 })),
    })
    setGuardando(false)
    if (e) return onError(mensajeError(e))
    onHecho(copia.destino, esCopia
      ? `Se copiaron ${data} partidas a ${nombreDe(copia.destino)}.`
      : `Se actualizaron ${data} partidas de ${nombrePlan}.`)
  }

  return (
    <Modal titulo={esCopia ? `Copiar «${nombrePlan}» a otro plan` : `Ajustar «${nombrePlan}»`}
      onCerrar={() => setCopia(null)} ancho="980px">
      <div className="copia-pres">
        <div className="copia-mandos">
          {esCopia && (
            <Campo etiqueta="Plan destino">
              <select value={copia.destino} onChange={(e) => cambiar({ destino: e.target.value })}>
                <option value="">Elige el plan…</option>
                <optgroup label="Ordinario">
                  {destinos.filter((p) => p.tipo === 'ordinario').map((p) => <option key={p.id} value={p.id}>Ordinario {p.anio}</option>)}
                </optgroup>
                <optgroup label="Extraordinarios">
                  {destinos.filter((p) => p.tipo === 'extraordinario').map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </optgroup>
              </select>
            </Campo>
          )}
          <Campo etiqueta="Aumentar un %">
            <input inputMode="decimal" value={copia.porcentaje} placeholder="0"
              onChange={(e) => cambiar({ porcentaje: e.target.value })} />
          </Campo>
          <Campo etiqueta="Redondear">
            <select value={copia.redondeo} onChange={(e) => cambiar({ redondeo: e.target.value })}>
              {REDONDEOS.map((r) => <option key={r.id} value={r.id}>{r.etiqueta}</option>)}
            </select>
          </Campo>
          <div className="campo-check">
            <button type="button" className="btn btn-suave" onClick={aplicarPorcentaje}>Aplicar a todas</button>
          </div>
        </div>
        <p className="tenue nota">
          Escribe el porcentaje y pulsa «Aplicar a todas». Puedes usar un número negativo para recortar.
          Después corrige a mano las partidas que necesiten otro importe, o desmárcalas para dejarlas fuera.
          {esCopia && yaExisten > 0 && ` ${yaExisten} subcuentas ya tienen partida en el plan destino y no se tocan.`}
        </p>
        <Aviso onCerrar={() => setError('')}>{error}</Aviso>

        {copia.cargando ? <Cargando /> : (
          <div className="tabla-envoltura copia-tabla">
            <table className="tabla">
              <thead>
                <tr>
                  <th className="col-check"> </th>
                  <th>Subcuenta</th>
                  <th className="num">Importe actual</th>
                  <th className="num">Importe nuevo</th>
                  <th className="num">Dif.</th>
                </tr>
              </thead>
              <tbody>
                {copia.lineas.map((l) => {
                  const fuera = !aplicable(l)
                  const nuevo = aNumero(l.monto) || 0
                  return (
                    <tr key={l.subcuenta_id} className={fuera || !l.incluir ? 'fila-apagada' : ''}>
                      <td className="col-check">
                        <input type="checkbox" checked={l.incluir && !fuera} disabled={fuera}
                          onChange={(e) => cambiarLinea(l.subcuenta_id, { incluir: e.target.checked })}
                          aria-label={`Incluir ${l.etiqueta}`} />
                      </td>
                      <td>
                        {l.etiqueta}
                        <small className="tenue bloque">{l.ministerio}{fuera && ` · ya existe en ${copia.destino}`}</small>
                      </td>
                      <td className="num">{dinero(l.base)}</td>
                      <td className="num col-importe">
                        {fuera || !l.incluir ? <span className="tenue">{dinero(l.base)}</span> : (
                          <InputMonto value={l.monto} onChange={(v) => cambiarLinea(l.subcuenta_id, { monto: v })} />
                        )}
                      </td>
                      <td className={'num' + (nuevo - l.base < 0 ? ' neg' : '')}>
                        {fuera || !l.incluir ? '–' : dinero(nuevo - l.base)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan="2">{activas.length} partidas</td>
                  <td className="num">{dinero(totalBase)}</td>
                  <td className="num">{dinero(totalNuevo)}</td>
                  <td className={'num' + (diferencia < 0 ? ' neg' : '')}>
                    {dinero(diferencia)}
                    {totalBase > 0 && <small className="tenue bloque">{(diferencia / totalBase * 100).toFixed(2).replace('.', ',')} %</small>}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <div className="botonera">
          <span className="espacio" />
          <button type="button" className="btn btn-suave" onClick={() => setCopia(null)}>Cancelar</button>
          <button type="button" className="btn btn-primario" disabled={guardando || copia.cargando} onClick={guardarTodo}>
            {guardando ? 'Guardando…' : esCopia ? 'Copiar al plan' : 'Guardar ajuste'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
