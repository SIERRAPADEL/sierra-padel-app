import { useEffect, useState, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { money } from '../lib/puntosAut';
import { ultimoDiaDe } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useApi } from '../hooks/useApi';
import Isotipo from '../components/Isotipo';
import PrenderAvisos from '../components/PrenderAvisos';
import { t, locale } from '../i18n';

// Estilo por nivel víbora (bolsa única): color + dibujo propio.
// Los niveles se pintaban con EMOJIS del sistema (🪱 / 🐍 / 🐍🔥 / 👑🐍). Cada teléfono los
// dibuja distinto, y los de nivel 3 y 4 eran dos emojis pegados que en varios aparatos
// salen separados o en blanco. German mandó ilustraciones propias (2026-08-10): se ven
// IGUAL en cualquier aparato y sistema operativo. El emoji queda sólo como respaldo de
// texto para donde no cabe una imagen.
// Los colores salen de cada dibujo, para que la insignia y el color del nivel no peleen.
const NIVEL_STYLE = {
  1: { color: '#E8607A', emoji: '🪱', img: '/lealtad/lombriz.png' },  // Lombriz
  2: { color: '#6B7A45', emoji: '🐍', img: '/lealtad/vibora.png'  },  // Víbora
  3: { color: '#A67C34', emoji: '🐍', img: '/lealtad/cobra.png'   },  // Cobra
  4: { color: '#3A3A3A', emoji: '🐍', img: '/lealtad/mamba.png'   },  // Mamba
};
// Insignia del nivel. Si el admin cargó un `badge_svg` en la base, ese manda (permite
// cambiar el arte sin desplegar); si no, el dibujo. `alt` lleva el nombre para que un
// lector de pantalla diga "Cobra" y no "imagen".
function NivelIcono({ nivel, orden, nombre, size = 40 }) {
  const st = NIVEL_STYLE[orden] || NIVEL_STYLE[1];
  if (nivel && nivel.badge_svg) {
    return <div style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: nivel.badge_svg }} />;
  }
  return (
    <img src={st.img} alt={nombre || ''} width={size} height={size}
         style={{ width: size, height: size, objectFit: 'contain', display: 'block' }} />
  );
}
const fmtMoney = n => '$' + Math.round(Number(n) || 0).toLocaleString(locale());
// 'AAAA-MM-DD' (día del club, ya calculado en el servidor) → «4 de noviembre» en el idioma de la app.
// Se arma al mediodía UTC para que ningún huso lo corra de día.
const fechaLarga = (iso) => {
  const d = new Date(String(iso || '').slice(0, 10) + 'T12:00:00Z');
  return isNaN(d) ? '' : d.toLocaleDateString(locale(), { day: 'numeric', month: 'long', timeZone: 'UTC' });
};
// Regalo tangible por día que juega, según nivel (Fase 2 al cobrar renta). Son llaves en
// español: se pintan con t(regalo).
const TANGIBLE_NIVEL = { 2: 'Agua 500 ml gratis', 3: 'Agua de 1 L gratis', 4: 'Overgrip SP gratis' };

// ── Countdown hook ─────────────────────────────────────────────────────────────
function useCountdown(expiresAt) {
  const [segs, setSegs] = useState(0);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setSegs(Math.max(0, Math.floor((new Date(expiresAt) - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  const mm = String(Math.floor(segs / 60)).padStart(2, '0');
  const ss = String(segs % 60).padStart(2, '0');
  return { segs, label: `${mm}:${ss}` };
}

// ── Helpers ───────────────────────────────────────────────────────────────────
// 📜 Las BASES de una promo (las genera el servidor de sus campos reales). Plegadas: una línea «Bases»
// que se abre con un toque, para no alargar la lista de promos.
function BasesPromo({ bases }) {
  if (!bases) return null;
  return (
    <details className="mt-1">
      <summary className="text-xs font-semibold text-gray-400 cursor-pointer select-none">{t('Bases')}</summary>
      <ul className="text-xs text-gray-500 leading-snug flex flex-col gap-0.5 mt-1">
        {String(bases).split('\n').filter(Boolean).map((l, i) => <li key={i}>• {l}</li>)}
      </ul>
    </details>
  );
}

function getNivelActual(niveles, nivelPC = 0) {
  for (let i = niveles.length - 1; i >= 0; i--) {
    if (nivelPC >= niveles[i].min_pc) return { ...niveles[i], index: i };
  }
  return { ...niveles[0], index: 0 };
}

// ── Componente principal ───────────────────────────────────────────────────────
export default function Puntos() {
  const { user } = useAuth();
  const { apiFetch } = useApi();
  const location = useLocation();
  const navigate = useNavigate();

  // 🔒 Puntos bloqueados por una cuenta sin pagar (German 22-oct-2026): se dice CUÁL cuenta.
  // Si el servidor todavía no tiene la ruta (404) o falla, no se pinta nada.
  const [bloqueo, setBloqueo] = useState(null);
  useEffect(() => {
    apiFetch('/pagos/puntos/mi-bloqueo').then(r => { if (r?.ok && r.data?.bloqueado) setBloqueo(r.data); }).catch(() => {});
  }, [apiFetch]);

  // 💰 Saldo a favor EN PESOS (German 26-oct-2026: «Sí, en la app y en la caja»). Taty traía
  // $200 a favor y en 6 visitas nadie se lo aplicó: ella no sabía que existía. Si el servidor
  // todavía no tiene la ruta o falla, no se pinta nada.
  const [saldoFavor, setSaldoFavor] = useState(null);
  useEffect(() => {
    apiFetch('/saldo-favor/mio').then(r => { if (r?.ok && r.data) setSaldoFavor(r.data); }).catch(() => {});
  }, [apiFetch]);

  const [niveles, setNiveles]   = useState([]);
  const [saldo, setSaldo]       = useState(null);
  const [miNivel, setMiNivel]   = useState(null);   // bolsa única + nivel víbora (/loyalty/mi-nivel)
  const [historial, setHistorial] = useState([]);
  const [tab, setTab]           = useState(() => {
    const qTab = new URLSearchParams(location.search).get('tab');     // viene del push (/puntos?tab=promos)
    const tb = qTab || location.state?.tab || 'beneficios';
    return ['beneficios', 'promos', 'historial'].includes(tb) ? tb : 'beneficios';
  });
  // Promos reclamables (motor de beneficios)
  const [promosDisp, setPromosDisp] = useState([]);
  const [promosMias, setPromosMias] = useState([]);
  const [promoMsg, setPromoMsg]     = useState(null);
  const [loadingPromo, setLoadingPromo] = useState('');

  // Canje flow
  const [canjeModal, setCanjeModal] = useState(null);  // { tipo }
  const [canjeActivo, setCanjeActivo] = useState(null); // { codigo, descripcion, expires_at, puntos_usados }
  const [loadingCanje, setLoadingCanje] = useState(false);
  const [canjeError, setCanjeError] = useState('');

  const { segs, label: countdown } = useCountdown(canjeActivo?.expires_at);

  const cargarDatos = useCallback(async () => {
    const [nivelesRes, me, hist, mn] = await Promise.all([
      apiFetch('/loyalty/niveles'),
      apiFetch('/auth/me'),
      apiFetch(`/loyalty/clientes/${user?.id}/historial`),
      apiFetch('/loyalty/mi-nivel'),
    ]);
    if (nivelesRes.ok && nivelesRes.data?.length) setNiveles(nivelesRes.data);
    if (me.ok)   setSaldo(me.data);
    if (hist.ok) setHistorial(hist.data);
    if (mn.ok)   setMiNivel(mn.data);
  }, [user?.id]);

  useEffect(() => { cargarDatos(); }, [cargarDatos]);

  // Promos reclamables: las que el cliente puede reclamar + las que ya reclamó.
  const cargarPromos = useCallback(async () => {
    const [disp, mias] = await Promise.all([
      apiFetch('/beneficios/app/disponibles'),
      apiFetch('/beneficios/app/mias'),
    ]);
    if (disp.ok) setPromosDisp(disp.data || []);
    if (mias.ok) setPromosMias(mias.data || []);
  }, []);

  useEffect(() => { cargarPromos(); }, [cargarPromos]);

  async function reclamarPromo(id) {
    setLoadingPromo(id);
    setPromoMsg(null);
    const data = await apiFetch(`/beneficios/app/reclamar/${id}`, { method: 'POST' });
    setLoadingPromo('');
    if (data.ok) {
      setPromoMsg({ ok: true, text: t('¡Promo reclamada! Se aplicará sola en la caja cuando el cajero te identifique.') });
      await cargarPromos();
    } else {
      setPromoMsg({ ok: false, text: data.error || t('No se pudo reclamar') });
    }
  }

  // Si el codigo expiro, limpiar
  useEffect(() => {
    if (canjeActivo && segs === 0) setCanjeActivo(null);
  }, [segs, canjeActivo]);

  // Si aun no cargaron los niveles, mostramos loading minimo
  if (niveles.length === 0) {
    return (
      <div className="page safe-bottom">
        <div className="bg-sp-gray px-5 pt-[env(safe-area-inset-top)] pb-4">
          <p className="text-white font-black text-lg pt-3">{t('Mis Puntos')}</p>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <p className="text-gray-400 text-sm">{t('Cargando...')}</p>
        </div>
      </div>
    );
  }

  const nivel     = getNivelActual(niveles, saldo?.nivel_pc || 0);
  const nextNivel = niveles[nivel.index + 1] || null;
  const progreso  = nextNivel
    ? Math.min(100, Math.round(((saldo?.nivel_pc - nivel.min_pc) / (nextNivel.min_pc - nivel.min_pc)) * 100))
    : 100;

  const pc = saldo?.puntos_cancha      ?? 0;
  const pr = saldo?.puntos_restaurante ?? 0;

  async function generarCodigo(tipo) {
    setLoadingCanje(true);
    setCanjeError('');
    const data = await apiFetch('/loyalty/canje/generar', {
      method: 'POST',
      body: JSON.stringify({ tipo }),
    });
    setLoadingCanje(false);
    if (data.ok) {
      setCanjeActivo(data.data);
      setCanjeModal(null);
    } else if (data.codigo === 'ADEUDO' && data.data && data.data.total != null) {
      // 🔴 18-nov-2026: quien debe no genera código. Se dice el monto del adeudo (lo gastado no se muestra).
      setCanjeError(t('Tienes un adeudo de {monto}; al pagarlo podrás usar tus puntos.', { monto: money(data.data.total) }));
    } else {
      setCanjeError(data.error || t('Error al generar codigo'));
    }
  }

  function formatFecha(iso) {
    return new Date(iso).toLocaleDateString(locale(), { day: '2-digit', month: 'short' });
  }

  // ── Pantalla de codigo activo ─────────────────────────────────────────────
  if (canjeActivo) {
    return (
      <div className="page safe-bottom">
        <div className="bg-sp-gray px-5 pt-[env(safe-area-inset-top)] pb-4">
          <p className="text-white font-black text-lg pt-3">{t('Codigo de canje')}</p>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center px-6 gap-6 py-8">
          <div className="text-center">
            <p className="text-gray-500 text-sm font-medium mb-1">{t('Muestra este codigo al cajero')}</p>
            <p className="text-xs text-gray-400">{canjeActivo.descripcion}</p>
          </div>

          <div className="bg-sp-gray rounded-3xl px-10 py-8 flex flex-col items-center gap-4 w-full max-w-xs">
            <span className="text-white text-5xl font-black tracking-[0.3em]">{canjeActivo.codigo}</span>
            <div className={`text-2xl font-bold tabular-nums ${segs < 60 ? 'text-red-400' : 'text-sp-green'}`}>
              {countdown}
            </div>
            <p className="text-gray-500 text-xs">{t('El codigo expira en {tiempo}', { tiempo: countdown })}</p>
          </div>

          <div className="bg-sp-green-light rounded-2xl px-5 py-3 text-center w-full max-w-xs">
            <p className="text-sp-green-dark text-xs font-medium">
              {t('Se descontaran {puntos} puntos al confirmar el cajero', { puntos: canjeActivo.puntos_usados })}
            </p>
          </div>

          <button
            onClick={() => setCanjeActivo(null)}
            className="text-gray-400 text-sm underline"
          >
            {t('Cancelar (no se descuentan puntos)')}
          </button>
        </div>
      </div>
    );
  }

  // ── Pantalla principal ─────────────────────────────────────────────────────
  return (
    <div className="page safe-bottom">
      <div className="bg-sp-gray px-5 pt-[env(safe-area-inset-top)] pb-4">
        <div className="pt-3">
          <p className="text-white font-black text-lg">{t('Mis Puntos')}</p>
        </div>
      </div>

      {/* Arranque del programa: mientras no arranca, la pantalla explica el programa pero
          NADA se puede pedir en caja todavía. Sin este aviso los socios iban al mostrador
          por su regalo y la cajera no tenía cómo dárselos (reportado 2026-08-04).
          La fecha viene del backend (LEALTAD_INICIO), no se escribe aquí. */}
      {miNivel && miNivel.arrancada === false && (
        <div className="mx-4 mt-4 rounded-2xl px-4 py-3 bg-amber-50 border border-amber-200">
          <p className="text-sm font-bold text-amber-700">🚦 {t('Arranca el {fecha}', { fecha: miNivel.inicio_texto })}</p>
          <p className="text-xs text-amber-700/80 mt-1">
            {t('Tus puntos ya se están guardando y aquí ves cómo funciona, pero los regalos y los canjes empiezan ese día. Antes de esa fecha la caja todavía no los puede aplicar.')}
          </p>
        </div>
      )}

      {/* 🔒 Puntos bloqueados: una cuenta suya de otro día quedó sin pagar */}
      {bloqueo && (bloqueo.cuentas || []).length > 0 && (
        <div className="mx-4 mt-4 rounded-2xl px-4 py-3 bg-amber-50 border border-amber-300">
          <p className="text-sm font-black text-amber-800">🔒 {t('Tus puntos están bloqueados')}</p>
          <p className="text-xs text-amber-800/90 mt-1">
            {t('Los sigues acumulando, pero no los puedes usar hasta que se liquide esta cuenta:')}
          </p>
          {bloqueo.cuentas.map(c => (
            <button key={c.cuenta_id} onClick={() => navigate(`/cuenta-vencida/${c.cuenta_id}`)}
              className="w-full text-left mt-2 rounded-xl bg-white border border-amber-200 px-3 py-2 active:scale-[0.99]">
              <p className="text-[13px] font-black text-gray-900">{t('Cuenta {folio}', { folio: c.folio || '' })} · {c.fecha} · {c.area}</p>
              <p className="text-[12px] text-gray-600">{t('Debes {monto}', { monto: money(c.saldo) })}{c.abierta_por ? ` · ${t('la abrió {nombre}', { nombre: c.abierta_por })}` : ''}</p>
              <p className="text-[12px] font-bold text-sp-green mt-0.5">{t('Ver detalle · ¿no es tuya o ya la pagaste?')} →</p>
            </button>
          ))}
        </div>
      )}

      {/* Bolsa única de puntos */}
      {(() => {
        const st = NIVEL_STYLE[miNivel?.nivel?.nivel] || NIVEL_STYLE[1];
        return (
          <div className="mx-4 mt-4 rounded-2xl p-5 text-white" style={{ background: 'linear-gradient(135deg, #1C1C1C, #2A2A2A)' }}>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-gray-400 font-semibold uppercase tracking-wide">{t('Mis puntos')}</p>
                <p className="text-4xl font-black mt-1">{miNivel?.saldo_puntos ?? 0}</p>
                <p className="text-sm mt-1" style={{ color: st.color }}>{t('= {monto} para usar en el club', { monto: fmtMoney(miNivel?.valor ?? 0) })}</p>
              </div>
              <Isotipo size={26} color={st.color} />
            </div>
            <p className="text-gray-500 text-xs mt-3">
              {t('🎾 Cancha y 🍽️ consumo suman a la misma bolsa. El cajero los aplica al pagar cuando te identifica.')}
            </p>
            {/* ⏳ Caducidad (German 2-nov-2026): el saldo vence a los 6 meses sin actividad. Sólo se
                pinta si el servidor la manda (con saldo y con la regla ya publicada). */}
            {miNivel?.vencimiento?.vence && (miNivel?.saldo_puntos ?? 0) > 0 && (
              <p className="text-xs mt-2" style={{ color: '#FBBF24' }}>
                ⏳ {t('Tus puntos vencen el {fecha} si no vienes. Cualquier visita o canje reinicia el plazo de 6 meses.', { fecha: fechaLarga(miNivel.vencimiento.vence) })}
              </p>
            )}
          </div>
        );
      })()}

      {/* 💰 Saldo a favor: dinero suyo, no puntos — va aparte y con su monto exacto, para que
          lo pida al pagar. Sólo aparece si tiene algo. */}
      {saldoFavor && saldoFavor.saldo > 0 && (
        <div className="mx-4 mt-3 rounded-2xl px-4 py-3 bg-sp-green-light">
          <p className="text-xs font-semibold uppercase tracking-wide text-sp-green-dark">💰 {t('Saldo a favor')}</p>
          <p className="text-3xl font-black text-sp-gray mt-1">{money(saldoFavor.saldo)}</p>
          <p className="text-xs text-gray-600 mt-1">
            {t('Es dinero tuyo en el club, en pesos. Al pagar, pídele al cajero que lo use.')}
          </p>
          {(saldoFavor.movimientos || []).length > 0 && (
            <div className="mt-2 pt-2 border-t border-black/5">
              <p className="text-[11px] text-gray-500 font-semibold">{t('Últimos movimientos')}</p>
              {saldoFavor.movimientos.slice(0, 3).map((m, i) => (
                <div key={i} className="flex items-start justify-between gap-3 mt-1">
                  <p className="text-[12px] text-gray-600 min-w-0">{formatFecha(m.created_at)} · {m.motivo}</p>
                  <p className={`text-[12px] font-bold shrink-0 ${m.monto >= 0 ? 'text-sp-green-dark' : 'text-gray-500'}`}>
                    {m.monto >= 0 ? '+' : '−'}{money(Math.abs(m.monto))}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Nivel víbora + progreso */}
      {miNivel?.nivel && (() => {
        const st  = NIVEL_STYLE[miNivel.nivel.nivel] || NIVEL_STYLE[1];
        const sig = miNivel.siguiente;
        const act = miNivel.actividad || { visitas: 0, gasto: 0 };
        return (
          <div className="mx-4 mt-3 card flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <NivelIcono nivel={miNivel.nivel} orden={miNivel.nivel.nivel} nombre={miNivel.nivel.nombre} size={48} />
                <div>
                  <span className="font-black text-lg" style={{ color: st.color }}>{miNivel.nivel.nombre}</span>
                  <p className="text-gray-400 text-xs">{t('Ganas ×{mult} puntos en cada visita', { mult: miNivel.nivel.mult })}</p>
                </div>
              </div>
            </div>

            <div className="text-xs text-gray-400">
              {act.visitas === 1
                ? t('Últimos 30 días: {visitas} visita', { visitas: act.visitas })
                : t('Últimos 30 días: {visitas} visitas', { visitas: act.visitas })}
            </div>

            {/* 📉 «Que sientan el bajón» (German 2-nov-2026): si no vuelve, qué día baja y qué le
                falta antes de esa fecha para conservar su nivel. */}
            {miNivel.mantener && (
              <div className="rounded-xl p-3 bg-amber-50 border border-amber-200">
                <p className="text-xs font-bold text-amber-800">
                  📉 {t('Si no vuelves, bajas de {nivel} el {fecha}.', { nivel: miNivel.mantener.nombre, fecha: fechaLarga(miNivel.mantener.baja_el) })}
                </p>
                <p className="text-xs text-amber-800/90 mt-1">
                  {miNivel.mantener.faltan_visitas === 1
                    ? t('Para no bajar, antes de esa fecha te falta 1 visita o {monto} de consumo.', { monto: fmtMoney(miNivel.mantener.faltan_gasto) })
                    : t('Para no bajar, antes de esa fecha te faltan {visitas} visitas o {monto} de consumo.', { visitas: miNivel.mantener.faltan_visitas, monto: fmtMoney(miNivel.mantener.faltan_gasto) })}
                </p>
              </div>
            )}

            {sig ? (
              <div className="bg-gray-50 rounded-xl p-3">
                <p className="text-xs text-gray-500">
                  {(() => {
                    // El nombre del nivel va en negritas y en su color; la frase se parte en {nivel}
                    // para que el orden lo decida cada idioma (en coreano va al principio).
                    const [antes, despues = ''] = t('Para subir a {nivel} te falta lo que llegue primero:').split('{nivel}');
                    return <>{antes}<b style={{ color: NIVEL_STYLE[miNivel.nivel.nivel + 1]?.color || st.color }}>{sig.nombre}</b>{despues}</>;
                  })()}
                </p>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <div className="bg-white rounded-lg p-2 text-center border border-gray-100">
                    <p className="text-lg font-black text-sp-gray">{sig.faltan_visitas > 0 ? sig.faltan_visitas : '✓'}</p>
                    <p className="text-[10px] text-gray-400">{sig.faltan_visitas > 0 ? t('visitas más') : t('visitas listas')}</p>
                  </div>
                  <div className="bg-white rounded-lg p-2 text-center border border-gray-100">
                    <p className="text-lg font-black text-sp-gray">{sig.faltan_gasto > 0 ? fmtMoney(sig.faltan_gasto) : '✓'}</p>
                    <p className="text-[10px] text-gray-400">{sig.faltan_gasto > 0 ? t('consumo más') : t('consumo listo')}</p>
                  </div>
                </div>
                <p className="text-[11px] text-gray-400 mt-2">{t('No tienes que jugar para subir: también cuenta lo que consumes 🍽️')}</p>
              </div>
            ) : (
              <p className="text-sm font-bold" style={{ color: st.color }}>👑 {t('¡Nivel máximo! Eres {nivel}.', { nivel: miNivel.nivel.nombre })}</p>
            )}
          </div>
        );
      })()}

      {/* Tabs */}
      <div className="mx-4 mt-3 flex gap-2">
        {[['beneficios', t('Beneficios')], ['promos', t('Promos')], ['historial', t('Movimientos')]].map(([val, label]) => (
          <button
            key={val}
            onClick={() => setTab(val)}
            className={`flex-1 py-2 rounded-xl text-xs font-semibold transition-colors ${
              tab === val ? 'bg-sp-green text-white' : 'bg-white text-gray-500 border border-gray-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab: Beneficios */}
      {tab === 'beneficios' && (
        <div className="mx-4 mt-3 flex flex-col gap-3 pb-24">
          {/* Cómo funciona */}
          <div className="card flex flex-col gap-2">
            <p className="text-sm font-bold text-sp-gray">{t('Cómo ganas 🐍')}</p>
            <p className="text-xs text-gray-500">
              {t('Ganas 1 punto por cada $20 que pagas en cancha, tienda y consumo, ya con descuentos. Cada punto vale $0.50, todo en una sola bolsa. No acumulan: el alcohol, los productos en promoción ni lo que pagas con puntos.')}
            </p>
            <p className="text-xs text-gray-500">
              {t('Entre más alto tu nivel, más rápido acumulas y desbloqueas un regalo por cada día que juegas.')}
            </p>
          </div>

          {/* Los niveles + tangibles */}
          <div className="card">
            <p className="text-xs font-bold text-gray-400 mb-3 uppercase tracking-wide">{t('Los niveles')}</p>
            <div className="flex flex-col gap-2">
              {(miNivel?.niveles || []).map((n) => {
                const st = NIVEL_STYLE[n.nivel] || NIVEL_STYLE[1];
                const esActual = n.nivel === miNivel?.nivel?.nivel;
                const regalo = TANGIBLE_NIVEL[n.nivel];
                return (
                  <div key={n.nivel} className={`flex items-start gap-3 py-2 px-3 rounded-xl ${esActual ? 'bg-gray-50' : ''}`}>
                    <NivelIcono nivel={n} orden={n.nivel} nombre={n.nombre} size={34} />
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-bold" style={{ color: st.color }}>{n.nombre}</p>
                        <span className="text-[10px] text-gray-400">{t('gana ×{mult}', { mult: n.mult })}</span>
                        {esActual && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-white" style={{ background: st.color }}>{t('Actual')}</span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400">
                        {n.nivel === 1 ? t('Desde tu primer punto') : t('{visitas} visitas o {monto} en 30 días', { visitas: n.min_visitas, monto: fmtMoney(n.min_gasto) })}
                      </p>
                      {regalo && <p className="text-xs mt-0.5" style={{ color: st.color }}>🎁 {t('{regalo} por día que juegas', { regalo: t(regalo) })}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-gray-400 mt-3">
              {t('Tu nivel es el mismo en la app y en la caja, y se mide por tus últimos 30 días. Si dejas de venir bajas de nivel solo, así que mantente activo 🎾')}
            </p>
            <p className="text-[11px] text-gray-400 mt-1">
              {t('Tus puntos vencen si pasan 6 meses sin que vengas ni los uses; te avisamos 30 y 7 días antes.')}
            </p>
          </div>
        </div>
      )}

      {/* Tab: Promos reclamables */}
      {tab === 'promos' && (
        <div className="mx-4 mt-3 flex flex-col gap-3 pb-24">
          {promoMsg && (
            <p className={`text-sm text-center font-medium ${promoMsg.ok ? 'text-sp-green' : 'text-red-500'}`}>{promoMsg.text}</p>
          )}

          <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">{t('Promos para ti')}</p>
          {promosDisp.length === 0 && (
            <div className="card text-center text-gray-400 text-sm py-6">{t('No hay promos disponibles ahora')}</div>
          )}
          {promosDisp.map(p => (
            <div key={p.id}>
            <div className="card flex items-center justify-between gap-3">
              <div className="flex-1">
                <p className="text-sm font-bold text-sp-gray">{p.nombre}</p>
                <p className="text-xs text-sp-green font-semibold">{p.valor}</p>
                {(p.monto_minimo || p.valido_hasta) && (
                  <p className="text-xs text-gray-400 mt-0.5">
                    {p.monto_minimo ? t('Mínimo ${monto}', { monto: p.monto_minimo }) : ''}
                    {p.monto_minimo && p.valido_hasta ? ' · ' : ''}
                    {p.valido_hasta ? t('Hasta {fecha}', { fecha: ultimoDiaDe(p) }) : ''}
                  </p>
                )}
                {/* 🔒 Promo atada a las notificaciones (German, 24-ago-2026: «condiciónale
                    las cervezas a que prenda las notificaciones»). SE VE aunque no la pueda
                    reclamar todavía: esconderla haría que nunca supiera que existe, y
                    entonces no incentiva nada — que es justo para lo que se puso. */}
                {p.bloqueada && (
                  <p className="text-xs text-amber-500 font-semibold mt-1">
                    🔔 {p.motivo_bloqueo}
                  </p>
                )}
                <BasesPromo bases={p.bases} />
              </div>
              <button
                onClick={() => reclamarPromo(p.id)}
                disabled={loadingPromo === p.id || p.bloqueada}
                className="py-2 px-4 rounded-xl text-xs font-bold text-white active:scale-95 transition-transform disabled:opacity-50"
                style={{ background: p.bloqueada ? '#9CA3AF' : nivel.color }}
              >
                {loadingPromo === p.id ? '...' : (p.bloqueada ? '🔒' : t('Reclamar'))}
              </button>
            </div>
            {/* El botón para prenderlas, PEGADO a la promo que las pide. Mandarlo a buscarlo
                a Perfil es donde se pierde la gente; aquí el premio y el paso están juntos. */}
            {p.bloqueada && (
              <div className="mt-2">
                <PrenderAvisos compacto motivo={t('Prende tus notificaciones y reclama: {promo}.', { promo: p.nombre })} />
              </div>
            )}
            </div>
          ))}

          {promosMias.length > 0 && (
            <>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wide mt-2">{t('Mis promos')}</p>
              {promosMias.map(p => (
                <div key={p.id} className="card flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <p className="text-sm font-bold text-sp-gray">{p.nombre}</p>
                    <p className="text-xs text-sp-green font-semibold">{p.valor}</p>
                    <BasesPromo bases={p.bases} />
                  </div>
                  <span className={`text-xs font-bold px-2 py-1 rounded-full ${p.estado === 'usada' ? 'bg-gray-100 text-gray-400' : 'bg-sp-green-light text-sp-green-dark'}`}>
                    {p.estado === 'usada' ? t('Usada') : t('Lista')}
                  </span>
                </div>
              ))}
            </>
          )}

          <p className="text-xs text-gray-400 text-center mt-2">
            {t('Las promos que reclames se aplican solas cuando el cajero te identifica en la caja.')}
          </p>
        </div>
      )}

      {/* Tab: Historial */}
      {tab === 'historial' && (
        <div className="mx-4 mt-3 flex flex-col gap-2 pb-24">
          {historial.length === 0 && (
            <div className="card text-center text-gray-400 text-sm py-8">{t('Sin movimientos aun')}</div>
          )}
          {/* El movimiento se nombra por su ORIGEN, no por el signo: un ajuste del club NO es
              un canje (decirle "canje" a lo que el cliente nunca gastó confunde y se ve mal). */}
          {historial.map(h => {
            const canje  = h.registrado_por === 'redencion_pos';
            const ajuste = h.registrado_por === 'ajuste_admin' || h.registrado_por === 'redencion_revert';
            const caduco = h.registrado_por === 'caducidad';
            const titulo = caduco ? t('⏳ Puntos vencidos (6 meses sin actividad)')
                         : canje  ? t('🎁 Puntos usados en el club')
                         : ajuste ? t('⚙️ Ajuste de puntos')
                         : h.tipo === 'renta'   ? t('🎾 Renta de cancha')
                         : h.tipo === 'consumo' ? t('🍽️ Consumo')
                         : h.tipo;
            return (
              <div key={h.id} className="card flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-sp-gray">{titulo}</p>
                  <p className="text-xs text-gray-400">{formatFecha(h.created_at)}</p>
                </div>
                <span className={`text-lg font-black ${h.puntos < 0 ? 'text-red-400' : 'text-sp-green'}`}>
                  {h.puntos > 0 ? '+' : ''}{h.puntos}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal de confirmacion de canje */}
      {canjeModal && (
        <div
          className="fixed inset-0 bg-black/60 flex items-end justify-center z-[60] px-4"
          style={{ paddingBottom: "max(32px, env(safe-area-inset-bottom))" }}
          onClick={() => setCanjeModal(null)}
        >
          {/* Tope de altura + scroll propio: un texto largo no debe empujar el botón fuera
              de la pantalla, que es como una caja deja de ser funcional (24-ago-2026). */}
          <div
            className="bg-white rounded-3xl p-6 w-full max-w-xs flex flex-col gap-4 overflow-y-auto overscroll-contain"
            style={{ maxHeight: "min(85dvh, calc(100vh - 48px))" }}
            onClick={e => e.stopPropagation()}
          >
            <div className="text-center">
              <p className="text-xl font-black text-sp-gray">
                {canjeModal.tipo === 'cancha' ? t('🎾 Canjear cancha') : t('🍽️ Canjear restaurante')}
              </p>
              <p className="text-sm text-gray-400 mt-1">
                {canjeModal.tipo === 'cancha'
                  ? `${nivel.pc_meta} PC → ${nivel.premio_cancha}`
                  : `${nivel.pr_meta} PR → ${nivel.premio_restaurante}`}
              </p>
            </div>
            <div className="bg-sp-green-light rounded-xl px-4 py-3 text-center">
              <p className="text-sp-green-dark text-sm">
                {t('Se generara un codigo de 6 digitos valido por 5 minutos. Muestraselo al cajero para aplicar el descuento.')}
              </p>
            </div>
            {canjeError && <p className="text-red-500 text-sm text-center">{canjeError}</p>}
            <button
              onClick={() => generarCodigo(canjeModal.tipo)}
              disabled={loadingCanje}
              className="btn-green disabled:opacity-50"
            >
              {loadingCanje ? t('Generando...') : t('Generar codigo')}
            </button>
            <button onClick={() => setCanjeModal(null)} className="text-gray-400 text-sm text-center">
              {t('Cancelar')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
