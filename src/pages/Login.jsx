import { useState } from 'react'
import { supabase, DOMINIO_INTERNO, mensajeError } from '../supabase'
import { Aviso } from '../components/ui'
import { guardarHuella, marcarAbierta, marcarCerrada } from '../bloqueo'

export default function Login({ config, aviso, limpiarAviso }) {
  const [usuario, setUsuario] = useState('')
  const [clave, setClave] = useState('')
  const [error, setError] = useState('')
  const [entrando, setEntrando] = useState(false)

  async function entrar(e) {
    e.preventDefault()
    setError(''); limpiarAviso()
    const u = usuario.trim().toLowerCase()
    if (!u || !clave) return setError('Escribe tu usuario y tu clave.')
    if (!navigator.onLine) return setError('Sin conexión. Para iniciar sesión hace falta internet; después la app funciona aunque se pierda la conexión.')
    setEntrando(true)
    try {
      let email = u
      if (!u.includes('@')) {
        const { data, error: er } = await supabase.rpc('email_de_usuario', { p_usuario: u })
        if (er) throw er
        email = data || `${u}@${DOMINIO_INTERNO}`
      }
      // Se marca antes de entrar: Supabase emite SIGNED_IN mientras se resuelve esta
      // llamada, y App mira esta marca para saber si debe mantener el bloqueo.
      marcarAbierta()
      const { data: ses, error: er } = await supabase.auth.signInWithPassword({ email, password: clave })
      if (er) throw er
      await guardarHuella(ses.user.id, clave)
    } catch (er) {
      marcarCerrada()          // si no se pudo entrar, la marca no debe quedarse puesta
      setError(mensajeError(er))
    } finally {
      setEntrando(false)
    }
  }

  return (
    <div className="login">
      <form className="login-caja" onSubmit={entrar}>
        <img className="login-logo" src={config?.icono_192_url || '/icon-192.png'} alt="" />
        <h1>{config?.nombre_app || 'Tesorería'}</h1>
        <p className="login-iglesia">{config?.nombre_iglesia}</p>
        <Aviso>{aviso || error}</Aviso>
        <label className="campo">
          <span className="campo-etiqueta">Usuario</span>
          <input autoFocus autoCapitalize="none" autoComplete="username" value={usuario}
            onChange={(e) => setUsuario(e.target.value)} />
        </label>
        <label className="campo">
          <span className="campo-etiqueta">Clave</span>
          <input type="password" autoComplete="current-password" value={clave}
            onChange={(e) => setClave(e.target.value)} />
        </label>
        <button className="btn btn-primario btn-ancho" disabled={entrando}>
          {entrando ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </div>
  )
}
