import { useEffect, useState } from 'react'
import { supabase, dinero, hoy } from '../supabase'
import Icono from '../components/Iconos'
import { leerEstado, suscribir } from '../offline'
import CalendarioPagos from '../components/CalendarioPagos'
import { Modal } from '../components/ui'
import { pagosParaAvisar, diasHasta, formatoIban } from '../pagos'

const CLAVE_AVISO = 'tesoreria-aviso-pagos'

const saludo = () => {
  const h = new Date().getHours()
  return h < 13 ? 'Buenos días' : h < 20 ? 'Buenas tardes' : 'Buenas noches'
}

// Pantalla de inicio: un acceso por módulo, con su color
export default function Inicio({ perfil, config, menu, ir, puede }) {
  const [saldos, setSaldos] = useState(null)
  const verSaldos = puede('resumen')
  useEffect(() => {
    if (!verSaldos) return
    supabase.rpc('resumen_periodo', { p_desde: hoy(), p_hasta: hoy() }).then(({ data }) => setSaldos(data))
  }, [verSaldos])

  // Avisos en las tarjetas
  const [avisos, setAvisos] = useState({})
  const [conexion, setConexion] = useState(leerEstado)
  useEffect(() => suscribir(setConexion), [])
  useEffect(() => {
    if (puede('gastos')) {
      supabase.from('gastos').select('id').is('fecha_pago', null)
        .then(({ data }) => setAvisos((a) => ({ ...a, gastos: data?.length || 0 })), () => {})
    }
    if (puede('banco')) {
      supabase.from('movimientos_banco').select('id').eq('estado', 'pendiente')
        .then(({ data }) => setAvisos((a) => ({ ...a, banco: data?.length || 0 })), () => {})
    }
    if (puede('presupuesto')) {
      // Ordinario del año en curso + cualquier extraordinario abierto (las obras no se ciñen a un año)
      supabase.from('v_presupuesto').select('id').lt('diferencia', 0).eq('plan_cerrado', false)
        .or(`and(plan_tipo.eq.ordinario,anio.eq.${new Date().getFullYear()}),plan_tipo.eq.extraordinario`)
        .then(({ data }) => setAvisos((a) => ({ ...a, presupuesto: data?.length || 0 })), () => {})
    }
  }, []) // eslint-disable-line
  const avisoDe = (id) => {
    if (id === 'gastos' && avisos.gastos) return `${avisos.gastos} por pagar`
    if (id === 'presupuesto' && avisos.presupuesto) return `${avisos.presupuesto} ${avisos.presupuesto === 1 ? 'subcuenta excedida' : 'subcuentas excedidas'}`
    if (id === 'caja' && conexion.pendientes) return `${conexion.pendientes} sin enviar`
    if (id === 'banco' && avisos.banco) return `${avisos.banco} por conciliar`
    if (id === 'pagos' && avisos.pagos) return `${avisos.pagos} por atender`
    return null
  }

  // Aviso de pagos al abrir la app (una vez al día)
  const verPagos = puede('gastos')
  const [avisoPagos, setAvisoPagos] = useState(null)
  useEffect(() => {
    if (!verPagos) return
    let visto = null
    try { visto = localStorage.getItem(CLAVE_AVISO) } catch { /* nada */ }
    pagosParaAvisar().then((l) => {
      setAvisos((a) => ({ ...a, pagos: l.length }))
      if (l.length && visto !== hoy()) setAvisoPagos(l)
    }).catch(() => {})
  }, [verPagos])
  const cerrarAviso = () => { try { localStorage.setItem(CLAVE_AVISO, hoy()) } catch { /* nada */ } setAvisoPagos(null) }

  const primerNombre = (perfil.nombre || '').split(' ')[0]

  return (
    <section className="pagina inicio">
      <header className="inicio-cab">
        <h1 className="inicio-saludo">{saludo()}, {primerNombre}</h1>
        {saldos && (
          <div className="inicio-saldos">
            <div className="principal"><span>Saldo total</span><strong>{dinero(saldos.saldo_actual)}</strong></div>
            <div><span>Efectivo</span><strong>{dinero(saldos.saldo_efectivo)}</strong></div>
            <div><span>Banco</span><strong>{dinero(saldos.saldo_banco)}</strong></div>
          </div>
        )}
      </header>

      <div className={'inicio-cuerpo' + (verPagos ? ' con-calendario' : '')}>
      <div className="inicio-rejilla">
        {menu.filter((m) => m.id !== 'inicio').map((m) => (
          <button key={m.id} className="modulo" onClick={() => ir(m.id)} style={{ '--color-modulo': m.color }}>
            {avisoDe(m.id) && <span className="modulo-aviso"><span aria-hidden="true">⚠</span> {avisoDe(m.id)}</span>}
            <span className="modulo-icono"><Icono nombre={m.icono} tam={24} /></span>
            <strong>{m.label}</strong>
            <span className="modulo-desc">{m.desc}</span>
          </button>
        ))}
      </div>
      {verPagos && (
        <aside className="panel inicio-calendario">
          <h2>Calendario de pagos</h2>
          <CalendarioPagos compacto ir={ir} />
        </aside>
      )}
      </div>

      {avisoPagos && (
        <Modal titulo="Pagos que requieren atención" onCerrar={cerrarAviso} clase="confirmacion" ancho="640px">
          <p className="tenue modal-ayuda">Este aviso aparece una vez al día al abrir la app.</p>
          <ul className="aviso-pagos">
            {avisoPagos.map((p) => {
              const d = diasHasta(p.fecha)
              return (
                <li key={p.clave} className={d < 0 ? 'vencido' : 'proximo'}>
                  <span className="aviso-cuando">{d < 0 ? `Vencido hace ${-d} día${d === -1 ? '' : 's'}` : d === 0 ? 'Hoy' : d === 1 ? 'Mañana' : `En ${d} días`}</span>
                  <span className="aviso-quien"><b>{p.proveedor || p.concepto}</b> · {p.concepto}{p.iban && <small>IBAN {formatoIban(p.iban)}</small>}</span>
                  <span className="aviso-monto">{p.monto != null ? dinero(p.monto) : ''}</span>
                </li>
              )
            })}
          </ul>
          <div className="botonera"><span className="espacio" />
            <button className="btn btn-suave" onClick={() => { cerrarAviso(); ir('pagos') }}>Ver calendario</button>
            <button className="btn btn-primario" autoFocus onClick={cerrarAviso}>Entendido</button>
          </div>
        </Modal>
      )}
    </section>
  )
}
