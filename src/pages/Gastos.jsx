import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, dinero, hoy, primerDiaMes, fmtFecha, aNumero, traerTodo, mensajeError } from '../supabase'
import { Aviso, Campo, Modal, Cargando, InputMonto, fmtMonto } from '../components/ui'
import Combobox from '../components/Combobox'
import NuevoRegistro from '../components/NuevoRegistro'
import { ComprobanteGasto } from '../components/Comprobantes'
import useOrden from '../components/useOrden'
import { AnalisisGastos } from '../components/Analisis'
import useConfirmar from '../components/Confirmar'

const vacio = () => ({ fecha: hoy(), fecha_pago: hoy(), pendiente: false, cuenta_id: '', subcuenta_id: '', proveedor_id: '', factura: '', concepto: '',
  modalidad: 'Banco', monto: '', autorizador_id: '', comentario: '', plan_id: '' })

// Nombre del plan al que se imputa un gasto
const etiquetaPlan = (p) => (p.tipo === 'ordinario' ? `Ordinario ${p.anio}` : p.nombre)

export default function Gastos({ config, puede }) {
  const [alta, setAlta] = useState(null)
  const [comprobante, setComprobante] = useState(null)
  const [confirmar, dialogo] = useConfirmar()
  const altaPermitida = puede('catalogos')
  const nuevoEn = (catalogo, extra) => (altaPermitida ? (texto) => setAlta({ catalogo, texto, extra }) : undefined)
  const [vista, setVista] = useState('registros')
  const [cuentas, setCuentas] = useState([])
  const [subcuentas, setSubcuentas] = useState([])
  const [proveedores, setProveedores] = useState([])
  const [autorizadores, setAutorizadores] = useState([])
  const [planes, setPlanes] = useState([])
  const [f, setF] = useState({ desde: primerDiaMes(), hasta: hoy(), cuenta: '', modalidad: '', estado: '', criterio: 'pago', texto: '', plan: '' })
  const [filas, setFilas] = useState(null)
  const [editando, setEditando] = useState(null)
  const [original, setOriginal] = useState(null)
  const [pres, setPres] = useState(null)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    supabase.from('cuentas').select('id,nro,ministerio,activo').order('nro').then(({ data }) => setCuentas(data || []))
    supabase.from('subcuentas').select('id,nro,nombre,cuenta_id,activo').order('nro').then(({ data }) => setSubcuentas(data || []))
    supabase.from('proveedores').select('id,nombre,cif_nie,activo').order('nombre').then(({ data }) => setProveedores(data || []))
    supabase.from('autorizadores').select('id,nombre,activo').order('nombre').then(({ data }) => setAutorizadores(data || []))
    supabase.from('presupuesto_planes').select('id,nombre,tipo,anio,cerrado').order('tipo').order('anio', { ascending: false }).order('nombre')
      .then(({ data }) => setPlanes(data || []))
  }, [])

  const cargar = useCallback(async () => {
    try {
      const datos = await traerTodo(() => {
        let q = supabase.from('v_gastos').select('*')
        // Las fechas filtran por fecha de pago (lo habitual) o por fecha de factura.
        // Las facturas pendientes no tienen fecha de pago, así que se filtran por su fecha.
        const campo = f.criterio === 'pago' && f.estado !== 'pendiente' ? 'fecha_pago' : 'fecha'
        if (f.desde) q = q.gte(campo, f.desde)
        if (f.hasta) q = q.lte(campo, f.hasta)
        if (f.cuenta) q = q.eq('cuenta_id', f.cuenta)
        if (f.plan === 'sin') q = q.is('plan_id', null)
        else if (f.plan) q = q.eq('plan_id', f.plan)
        if (f.modalidad) q = q.eq('modalidad', f.modalidad)
        if (f.estado === 'pendiente') q = q.is('fecha_pago', null)
        if (f.estado === 'pagado') q = q.not('fecha_pago', 'is', null)
        return q.order('fecha', { ascending: false }).order('creado_en', { ascending: false })
      })
      setFilas(datos)
    } catch (e) { setMsg({ t: 'error', m: mensajeError(e) }) }
  }, [f.desde, f.hasta, f.cuenta, f.modalidad, f.estado, f.criterio, f.plan])
  useEffect(() => { cargar() }, [cargar])

  // Presupuesto de la subcuenta elegida dentro del plan al que se imputa el gasto
  const anioGasto = editando?.fecha?.slice(0, 4)
  const planGasto = planes.find((p) => p.id === editando?.plan_id)
  useEffect(() => {
    setPres(null)
    if (!editando?.subcuenta_id || !editando?.plan_id) return
    supabase.from('v_presupuesto').select('monto,ejecutado,pendiente,diferencia')
      .eq('subcuenta_id', editando.subcuenta_id).eq('plan_id', editando.plan_id).maybeSingle()
      .then(({ data }) => setPres(data || { sin: true }))
  }, [editando?.subcuenta_id, editando?.plan_id])

  const visibles = useMemo(() => {
    const t = f.texto.trim().toLowerCase()
    if (!filas) return []
    if (!t) return filas
    return filas.filter((x) => `${x.concepto || ''} ${x.proveedor || ''} ${x.factura || ''} ${x.subcuenta} ${x.comentario || ''}`.toLowerCase().includes(t))
  }, [filas, f.texto])
  const total = visibles.reduce((s, x) => s + Number(x.monto), 0)
  const [ordenadas, th] = useOrden(visibles, { subcuenta: (x) => Number(x.nro_subcuenta), monto: (x) => Number(x.monto) })

  let disponible = null
  if (pres && !pres.sin && editando) {
    const mismoOriginal = original && original.subcuenta_id === editando.subcuenta_id && original.plan_id === editando.plan_id
    disponible = Number(pres.diferencia) + (mismoOriginal ? Number(original.monto) : 0) - (aNumero(editando.monto) || 0)
  }

  // Plan ordinario que corresponde a un año, para proponerlo por defecto
  const ordinarioDe = (anio) => planes.find((p) => p.tipo === 'ordinario' && String(p.anio) === String(anio))

  function abrir(x) {
    if (!x) { setOriginal(null); return setEditando({ ...vacio(), plan_id: ordinarioDe(hoy().slice(0, 4))?.id || '' }) }
    setOriginal(x)
    setEditando({
      id: x.id, fecha: x.fecha, fecha_pago: x.fecha_pago || '', fecha_vencimiento: x.fecha_vencimiento || '', pendiente: !x.fecha_pago, cuenta_id: x.cuenta_id, subcuenta_id: x.subcuenta_id, proveedor_id: x.proveedor_id || '',
      factura: x.factura || '', concepto: x.concepto || '', modalidad: x.modalidad, monto: fmtMonto(x.monto),
      autorizador_id: x.autorizador_id || '', comentario: x.comentario || '', plan_id: x.plan_id || '',
    })
  }

  async function guardar(e) {
    e.preventDefault()
    const m = aNumero(editando.monto)
    if (!editando.subcuenta_id) return setMsg({ t: 'error', m: 'Elige cuenta y subcuenta.' })
    if (!editando.concepto.trim()) return setMsg({ t: 'error', m: 'Escribe el concepto.' })
    if (!editando.autorizador_id) return setMsg({ t: 'error', m: 'Elige quién autoriza.' })
    if (!(m > 0)) return setMsg({ t: 'error', m: 'El monto debe ser mayor que cero.' })
    const datos = {
      fecha: editando.fecha, fecha_pago: editando.pendiente ? null : (editando.fecha_pago || editando.fecha),
      fecha_vencimiento: editando.pendiente ? (editando.fecha_vencimiento || null) : null, subcuenta_id: editando.subcuenta_id, proveedor_id: editando.proveedor_id || null,
      factura: editando.factura.trim() || null, concepto: editando.concepto.trim(), modalidad: editando.modalidad,
      monto: Math.round(m * 100) / 100, autorizador_id: editando.autorizador_id, comentario: editando.comentario.trim() || null,
      plan_id: editando.plan_id || null,
    }
    const sub = subcuentas.find((x) => x.id === datos.subcuenta_id)
    if (!await confirmar({ titulo: editando.id ? '¿Guardar los cambios?' : '¿Registrar este gasto?', textoSi: editando.id ? 'Sí, guardar' : 'Sí, registrar',
      mensaje: <><b>{dinero(datos.monto)}</b> en <b>{sub?.nro} · {sub?.nombre}</b>: {datos.concepto} ({datos.modalidad}; factura del {fmtFecha(datos.fecha)}; {datos.fecha_pago ? `pagado el ${fmtFecha(datos.fecha_pago)}` : 'pendiente de pago'}).</> })) return
    const { error } = editando.id
      ? await supabase.from('gastos').update(datos).eq('id', editando.id)
      : await supabase.from('gastos').insert(datos)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setEditando(null); setMsg({ t: 'ok', m: 'Gasto guardado.' }); cargar()
  }

  async function borrar() {
    if (!await confirmar({ titulo: '¿Eliminar este gasto?', textoSi: 'Sí, eliminar', peligro: true,
      mensaje: <>Vas a eliminar el gasto <b>{editando.concepto}</b> de <b>{dinero(aNumero(editando.monto))}</b>. Esta acción no se puede deshacer.</> })) return
    const { error } = await supabase.from('gastos').delete().eq('id', editando.id)
    if (error) return setMsg({ t: 'error', m: mensajeError(error) })
    setEditando(null); cargar()
  }

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const setV = (k) => (v) => setEditando((p) => (k === 'cuenta_id' ? { ...p, cuenta_id: v, subcuenta_id: '' } : { ...p, [k]: v }))
  const setE = (k) => (e) => {
    const v = e.target.value
    setEditando((p) => (k === 'cuenta_id' ? { ...p, cuenta_id: v, subcuenta_id: '' } : { ...p, [k]: v }))
  }
  const activos = (lista, actual) => lista.filter((x) => x.activo || x.id === actual)

  return (
    <section className="pagina con-tabla">
      <div className="titulo-accion">
        <h1>Gastos</h1>
        <button className="btn btn-primario" onClick={() => abrir(null)}>Nuevo gasto</button>
      </div>
      <div className="pestanas" role="tablist">
        <button role="tab" aria-selected={vista === 'registros'} className={vista === 'registros' ? 'sel' : ''} onClick={() => setVista('registros')}>Registros</button>
        <button role="tab" aria-selected={vista === 'analisis'} className={vista === 'analisis' ? 'sel' : ''} onClick={() => setVista('analisis')}>Análisis</button>
      </div>
      {vista === 'analisis' ? <AnalisisGastos config={config} /> : (
        <div className="flex-resto">
      <div className="filtros">
        <Campo etiqueta="Fechas por">
          <select value={f.criterio} onChange={set('criterio')} disabled={f.estado === 'pendiente'}>
            <option value="pago">Fecha de pago</option>
            <option value="factura">Fecha de factura</option>
          </select>
        </Campo>
        <Campo etiqueta="Desde"><input type="date" value={f.desde} onChange={set('desde')} /></Campo>
        <Campo etiqueta="Hasta"><input type="date" value={f.hasta} onChange={set('hasta')} /></Campo>
        <Campo etiqueta="Cuenta">
          <select value={f.cuenta} onChange={set('cuenta')}>
            <option value="">Todas</option>
            {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nro} · {c.ministerio}</option>)}
          </select>
        </Campo>
        <Campo etiqueta="Presupuesto">
          <select value={f.plan} onChange={set('plan')}>
            <option value="">Todos</option>
            {planes.map((p) => <option key={p.id} value={p.id}>{etiquetaPlan(p)}</option>)}
            <option value="sin">Sin presupuesto</option>
          </select>
        </Campo>
        <Campo etiqueta="Estado">
          <select value={f.estado} onChange={set('estado')}><option value="">Todos</option><option value="pagado">Pagados</option><option value="pendiente">Pendientes de pago</option></select>
        </Campo>
        <Campo etiqueta="Modalidad">
          <select value={f.modalidad} onChange={set('modalidad')}><option value="">Todas</option><option>Efectivo</option><option>Banco</option></select>
        </Campo>
        <Campo etiqueta="Buscar"><input value={f.texto} onChange={set('texto')} placeholder="Concepto, proveedor…" /></Campo>
      </div>
      <Aviso tipo={msg?.t} onCerrar={() => setMsg(null)}>{msg?.m}</Aviso>
      <p className="tenue nota">
        {f.estado === 'pendiente'
          ? 'Las facturas pendientes no tienen fecha de pago, así que se filtran por la fecha de la factura.'
          : f.criterio === 'pago'
            ? 'Las fechas filtran por fecha de pago; las facturas aún sin pagar no aparecen (míralas con Estado: Pendientes de pago).'
            : 'Las fechas filtran por la fecha de la factura, no por cuándo se pagó.'}
      </p>

      {!filas ? <Cargando /> : (
        <div className="tabla-envoltura">
          <table className="tabla">
            <thead><tr>{th('fecha', f.criterio === 'factura' && f.estado !== 'pendiente' ? 'Factura ·' : 'Factura')}{th('fecha_pago', f.criterio === 'pago' && f.estado !== 'pendiente' ? 'Pago ·' : 'Pago')}{th('subcuenta', 'Subcuenta')}{th('concepto', 'Concepto')}{th('proveedor', 'Proveedor')}{th('modalidad', 'Modalidad')}{th('monto', 'Monto', 'num')}</tr></thead>
            <tbody>
              {ordenadas.map((x) => (
                <tr key={x.id} className="clic" onClick={() => abrir(x)}>
                  <td>{fmtFecha(x.fecha)}</td>
                  <td>{x.fecha_pago ? fmtFecha(x.fecha_pago) : <span className="etiqueta-pendiente">Pendiente</span>}</td>
                  <td>{x.nro_subcuenta} · {x.subcuenta}<small className="sub">{x.ministerio}</small></td>
                  <td>{x.concepto}</td><td>{x.proveedor}</td><td>{x.modalidad}</td>
                  <td className="num">{dinero(x.monto)}</td>
                </tr>
              ))}
              {visibles.length === 0 && <tr><td colSpan="7" className="tenue">No hay gastos con estos filtros.</td></tr>}
            </tbody>
            <tfoot><tr><td colSpan="6">{visibles.length} movimientos</td><td className="num">{dinero(total)}</td></tr></tfoot>
          </table>
        </div>
      )}

        </div>
      )}
      {editando && (
        <Modal titulo={editando.id ? 'Editar gasto' : 'Nuevo gasto'} onCerrar={() => setEditando(null)} ancho="720px">
          <form className="formulario" onSubmit={guardar}>
            <Campo etiqueta="Nº de factura"><input value={editando.factura} onChange={setE('factura')} /></Campo>
            <Campo etiqueta="Fecha de la factura"><input type="date" required value={editando.fecha} onChange={setE('fecha')} /></Campo>
            <Campo etiqueta="Fecha de pago" ayuda={editando.pendiente ? 'No resta de los saldos hasta que se pague.' : 'Día en que salió el dinero.'}>
              <input type="date" value={editando.pendiente ? '' : editando.fecha_pago} disabled={editando.pendiente}
                onChange={setE('fecha_pago')} required={!editando.pendiente} />
            </Campo>
            <label className="check campo-check">
              <input type="checkbox" checked={editando.pendiente} onChange={(e) => setEditando({ ...editando, pendiente: e.target.checked, fecha_pago: e.target.checked ? '' : (editando.fecha_pago || hoy()) })} />
              Pendiente de pago
            </label>
            {editando.pendiente && (
              <Campo etiqueta="Fecha de vencimiento" ayuda="Aparecerá en el calendario de pagos ese día.">
                <input type="date" value={editando.fecha_vencimiento || ''} onChange={setE('fecha_vencimiento')} />
              </Campo>
            )}
            <Campo etiqueta="Presupuesto al que se imputa" ancho="completo"
              ayuda="Déjalo en «Sin presupuesto» para gastos que no consumen ninguna partida, como las ofrendas finalistas.">
              <select value={editando.plan_id} onChange={setE('plan_id')}>
                <option value="">Sin presupuesto</option>
                <optgroup label="Ordinario">
                  {planes.filter((p) => p.tipo === 'ordinario').map((p) =>
                    <option key={p.id} value={p.id}>Ordinario {p.anio}</option>)}
                </optgroup>
                <optgroup label="Extraordinarios">
                  {planes.filter((p) => p.tipo === 'extraordinario' && (!p.cerrado || p.id === editando.plan_id)).map((p) =>
                    <option key={p.id} value={p.id}>{p.nombre}{p.cerrado ? ' (cerrado)' : ''}</option>)}
                </optgroup>
              </select>
            </Campo>
            <Campo etiqueta="Cuenta (ministerio)">
              <Combobox required valor={editando.cuenta_id} onCambio={setV('cuenta_id')} onNuevo={nuevoEn('cuentas')} etiquetaNuevo="Nueva cuenta"
                opciones={activos(cuentas, editando.cuenta_id).map((c) => ({ id: c.id, etiqueta: `${c.nro} · ${c.ministerio}` }))} />
            </Campo>
            <Campo etiqueta="Subcuenta">
              <Combobox required valor={editando.subcuenta_id} onCambio={setV('subcuenta_id')} disabled={!editando.cuenta_id}
                onNuevo={nuevoEn('subcuentas', { cuenta_id: editando.cuenta_id })} etiquetaNuevo="Nueva subcuenta"
                placeholder={editando.cuenta_id ? 'Escribe para buscar…' : 'Primero la cuenta'}
                opciones={activos(subcuentas, editando.subcuenta_id).filter((s) => s.cuenta_id === editando.cuenta_id)
                  .map((s) => ({ id: s.id, etiqueta: `${s.nro} · ${s.nombre}` }))} />
            </Campo>
            {pres && (
              <div className={'presupuesto-info campo-completo' + (disponible !== null && disponible < 0 ? ' excedido' : '')}>
                {pres.sin
                  ? `Esta subcuenta no tiene partida en «${planGasto ? etiquetaPlan(planGasto) : 'el plan elegido'}».`
                  : <>{planGasto ? etiquetaPlan(planGasto) : 'Presupuesto'}: {dinero(pres.monto)} · disponible tras este gasto: <b>{dinero(disponible)}</b></>}
              </div>
            )}
            <Campo etiqueta="Concepto" ancho="completo"><input required value={editando.concepto} onChange={setE('concepto')} /></Campo>
            <Campo etiqueta="Proveedor (opcional)">
              <Combobox permitirVacio etiquetaVacio="Sin proveedor" valor={editando.proveedor_id} onCambio={setV('proveedor_id')}
                onNuevo={nuevoEn('proveedores')} etiquetaNuevo="Nuevo proveedor"
                opciones={activos(proveedores, editando.proveedor_id).map((p) => ({ id: p.id, etiqueta: p.nombre, detalle: p.cif_nie }))} />
            </Campo>
            <Campo etiqueta="Autoriza">
              <Combobox required valor={editando.autorizador_id} onCambio={setV('autorizador_id')}
                onNuevo={nuevoEn('autorizadores')} etiquetaNuevo="Nuevo autorizador"
                opciones={activos(autorizadores, editando.autorizador_id).map((a) => ({ id: a.id, etiqueta: a.nombre }))} />
            </Campo>
            <Campo etiqueta="Modalidad">
              <select value={editando.modalidad} onChange={setE('modalidad')}><option>Banco</option><option>Efectivo</option></select>
            </Campo>
            <Campo etiqueta="Monto"><InputMonto required value={editando.monto} onChange={(v) => setEditando((p) => ({ ...p, monto: v }))} /></Campo>
            <Campo etiqueta="Comentario" ancho="completo"><input value={editando.comentario} onChange={setE('comentario')} /></Campo>
            <div className="botonera">
              {editando.id && <button type="button" className="btn btn-peligro" onClick={borrar}>Eliminar</button>}
              {editando.id && original && <button type="button" className="btn btn-suave" onClick={() => setComprobante(original)}>Comprobante</button>}
              <span className="espacio" />
              <button type="button" className="btn btn-suave" autoFocus={!!editando.id} onClick={() => setEditando(null)}>Cancelar</button>
              <button className="btn btn-primario">Guardar gasto</button>
            </div>
          </form>
        </Modal>
      )}
      {alta && (
        <NuevoRegistro catalogo={alta.catalogo} texto={alta.texto} extra={alta.extra} onCerrar={() => setAlta(null)}
          onCreado={(fila) => {
            const f = { ...fila, activo: true }
            if (alta.catalogo === 'cuentas') { setCuentas((l) => [...l, f].sort((a, b) => a.nro - b.nro)); setV('cuenta_id')(fila.id) }
            if (alta.catalogo === 'subcuentas') {
              setSubcuentas((l) => [...l, f].sort((a, b) => a.nro - b.nro))
              setEditando((p) => ({ ...p, cuenta_id: fila.cuenta_id, subcuenta_id: fila.id }))
            }
            if (alta.catalogo === 'proveedores') { setProveedores((l) => [...l, f].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))); setV('proveedor_id')(fila.id) }
            if (alta.catalogo === 'autorizadores') { setAutorizadores((l) => [...l, f].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))); setV('autorizador_id')(fila.id) }
          }} />
      )}
      {comprobante && <ComprobanteGasto gasto={comprobante} config={config} onCerrar={() => setComprobante(null)} />}
      {dialogo}
    </section>
  )
}
