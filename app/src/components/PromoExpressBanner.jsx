import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { BACKEND, UBICACIONES, nombreUbicacion } from '../lib/constants';
import PrenderAvisos from './PrenderAvisos';
import { t } from '../i18n';

/**
 * EL ESCAPARATE — un banner rotativo con las promociones del día, arriba en Home.
 *
 * German (24-ago-2026), en cuatro pasos que fueron formando el diseño:
 *   1. «un banner con las promociones del día, bien ubicada para que no estorbe pero la
 *      gente las vea; abajo del nombre como está plantada la promo de la primera renta»
 *   2. «funciona para los que no tienen las notificaciones prendidas, y ese puede ser un
 *      gancho: reclámala siempre y cuando prendas las notificaciones»
 *   3. «que TODO TIPO de promociones puedan ser anunciadas en ese espacio, no quiero que
 *      pongamos una promo express y no se pueda poner ahí por algún detalle»
 *   4. «quiero que sea UN banner, que con el tiempo vaya cambiando la promo. Título en
 *      grande, explicación al dar click. No quiero mucho texto en la tarjeta del banner,
 *      la gente no lee; no es funcional»
 *
 * 🔑 POR ESO LA TARJETA CASI NO TIENE TEXTO: sólo el título en grande y, si corre el reloj,
 * el tiempo. La descripción, los horarios y el botón viven en la hoja que se abre al tocar.
 * Una tarjeta con tres renglones de explicación no la lee nadie y ocupa media pantalla.
 *
 * 🔴 LO QUE ESTABA MAL ANTES: se mostraba UNA promo express y sólo durante su ventana de 90
 * minutos. El resto del día el banner no existía, así que quien no recibió el push nunca se
 * enteraba — 61 de 131 clientes con cuenta no tienen notificaciones. Y una cortesía cargada
 * por el motor de descuentos no cabía aquí "por un detalle": vive en otra tabla. Ahora pinta
 * lo que le dé /escaparate, sin saber de dónde salió: fuente nueva = aparece sola.
 */

// 3 segundos por promo, en el mismo lugar (German, 24-ago: «si hay 3 promos, que vayan
// apareciendo 3 segs por promo en el mismo lugar»).
const ROTA_MS = 3000;

export default function PromoExpressBanner() {
  const navigate = useNavigate();
  const [items, setItems]           = useState([]);
  const [i, setI]                   = useState(0);
  const [ahora, setAhora]           = useState(Date.now());
  const [abierta, setAbierta]       = useState(null);   // la promo que se está viendo
  const [ubicacion, setUbicacion]   = useState('');
  const [reclamando, setReclamando] = useState(false);
  const [reclamado, setReclamado]   = useState(null);
  const [errorMsg, setErrorMsg]     = useState('');

  const token = () => localStorage.getItem('sp_token');

  const cargar = useCallback(async () => {
    try {
      const tk = token();
      const r = await fetch(`${BACKEND}/api/promos-express/escaparate`, {
        headers: tk ? { Authorization: `Bearer ${tk}` } : {},
      });
      const d = await r.json();
      if (d.ok) setItems(d.data || []);
    } catch { /* sin conexión: el banner no se pinta y ya */ }
  }, []);

  useEffect(() => {
    cargar();
    const poll = setInterval(cargar, 30000);
    return () => clearInterval(poll);
  }, [cargar]);

  // ROTACIÓN CONTINUA, pausada sólo mientras la hoja está abierta — si siguiera girando
  // detrás, al cerrar aparecería otra promo y se sentiría que la app hace cosas sola.
  // Un toque NO la detiene para siempre: la tarjeta captura la promo que se estaba viendo
  // (setAbierta(it)), así que aunque cambie justo al tocar, la hoja abre la correcta.
  useEffect(() => {
    if (items.length < 2 || abierta) return;
    const t = setInterval(() => setI(v => (v + 1) % items.length), ROTA_MS);
    return () => clearInterval(t);
  }, [items.length, abierta]);

  // Un solo reloj para todas las cuentas regresivas. Un setInterval por tarjeta es lo que
  // calienta el teléfono de la gente sin que nadie sepa por qué.
  useEffect(() => {
    if (!items.some(x => x.expira_at)) return;
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [items]);

  // Si la lista se encoge (una promo cerró su plazo), el índice puede quedar fuera.
  useEffect(() => { if (i >= items.length) setI(0); }, [i, items.length]);

  // Sólo las promos de PEDIDO (tipo 1) se entregan en una mesa. A una de CANCHA (tipo 2)
  // preguntarle «¿dónde estás?» es fricción justo al convertir, y el dato no se usa para nada.
  const pideUbicacion = it => it.origen === 'express' && String(it.tipo) === '1';

  // El Botanero no se RECLAMA, se APUNTA: su tarjeta trae `url` y el botón navega en vez de
  // pedir un cupón. Se pregunta por el CAMPO, no por el origen, para que la próxima fuente
  // que sólo lleve a una pantalla funcione sin volver a tocar esto.
  const esLink = it => !!(it && it.url);

  async function reclamar(it, extra) {
    // 🎂 2x1 de cumpleaños (German 25-sep): el cupón ya es suyo; se va directo a apartar
    // LAS DOS canchas de una vez, sin el viaje de ida y vuelta de antes.
    if (it.dos_canchas) {
      setAbierta(null);
      navigate(`/reservar?${new URLSearchParams({ cumple: it.dos_canchas.codigo, titulo: it.titulo,
        desde: it.dos_canchas.desde || '', hasta: it.dos_canchas.hasta || '' })}`);
      return;
    }
    if (reclamando && !extra) return;
    setReclamando(true);
    setErrorMsg('');
    try {
      const tk = token();
      const url = it.origen === 'beneficio'
        ? `${BACKEND}/api/beneficios/app/reclamar/${it.id}`
        : `${BACKEND}/api/promos-express/${it.id}/reclamar`;
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
        body: JSON.stringify({ ...(pideUbicacion(it) ? { ubicacion } : {}), ...(extra || {}) }),
      });
      const d = await r.json();
      // Promo de una sola rama (German, 24-sep: «promo mujeres»): si su nivel no dice si es
      // mujer u hombre, el servidor pregunta. Se contesta UNA vez y queda en su ficha.
      if (!d.ok && d.pide_sexo && !extra) {
        const soloH = d.solo_sexo === 'H';
        const exclusiva = soloH ? t('Esta promo es exclusiva para hombres.') : t('Esta promo es exclusiva para mujeres.');
        const es = window.confirm(exclusiva + '\n\n' + (soloH ? t('¿Eres hombre?') : t('¿Eres mujer?')));
        if (es) return reclamar(it, { sexo: d.solo_sexo });
        setErrorMsg(d.error || exclusiva);
        setReclamando(false);
        return;
      }
      if (d.ok) {
        setAbierta(null);
        if (it.origen === 'beneficio') {
          setReclamado({ beneficio: true, titulo: it.titulo });
        } else {
          setReclamado({ ...d.data, tipo: d.tipo || it.tipo || '1', titulo: it.titulo });
          // Vale igual la primera vez o si ya lo tenía (d.repetido): en los dos casos hay
          // que llevarlo a reservar, que es donde se usa el cupón.
          if (String(d.tipo || it.tipo) === '2') {
            navigate(`/reservar?${new URLSearchParams({
              promo: d.data.codigo, titulo: it.titulo,
              // Sólo se MUESTRA (el servidor pone el precio). En un paquete, el total anunciado.
              precio: it.precio_anunciado || d.precio_preferencial || it.precio_preferencial || '',
            })}`);
          }
        }
        cargar();
      } else if (d.requiere_push) {
        // No es un error del cliente: le falta un paso. Se recarga para que la promo salga
        // con su candado y su botón, en vez de dejarle un texto rojo que no dice qué hacer.
        cargar();
      } else {
        setErrorMsg(d.error || t('No se pudo reclamar la promo'));
      }
    } catch {
      setErrorMsg(t('Error de conexión. Intenta de nuevo.'));
    }
    setReclamando(false);
    setUbicacion('');
  }

  // ── Post-reclamo ────────────────────────────────────────────────────────────
  if (reclamado) {
    const esBen = reclamado.beneficio;
    return (
      <div style={{ background: 'linear-gradient(135deg,var(--sp-dark-a),var(--sp-dark-b))', border: '1px solid var(--sp-on-dark)', borderRadius: 18, padding: 16 }}>
        <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--sp-on-dark)' }}>{t('Promo reclamada')}</p>
        {esBen ? (<>
          <p style={{ color: 'white', fontWeight: 900, fontSize: 18 }}>{reclamado.titulo}</p>
          <p className="text-sm mt-1" style={{ color: '#c4c4d8' }}>
            {t('Se aplica sola en la caja cuando el cajero te identifique.')}
          </p>
        </>) : (<>
          <div style={{ background: 'rgb(var(--sp-on-dark-rgb) / .1)', border: '1px solid rgb(var(--sp-on-dark-rgb) / .3)', borderRadius: 12, padding: 14, textAlign: 'center', marginBottom: 10 }}>
            <p style={{ fontSize: 30, fontWeight: 900, letterSpacing: '0.15em', color: 'var(--sp-on-dark)' }}>{reclamado.codigo}</p>
            <p className="text-sm mt-1" style={{ color: '#c4c4d8' }}>
              {reclamado.tipo === '2' ? t('Úsalo al reservar tu cancha') : t('Tu pedido ya llegó a caja')}
            </p>
          </div>
          {reclamado.tipo !== '2' && (
            <button onClick={() => navigate('/pedir')}
              style={{ width: '100%', padding: 11, background: 'rgb(var(--sp-on-dark-rgb) / .12)', border: '1px solid rgb(var(--sp-on-dark-rgb) / .35)', color: 'var(--sp-on-dark)', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
              {t('Hacer otro pedido →')}
            </button>
          )}
        </>)}
      </div>
    );
  }

  if (!items.length) return null;

  const it   = items[Math.min(i, items.length - 1)];
  const segs = it.expira_at ? Math.max(0, Math.floor((new Date(it.expira_at) - ahora) / 1000)) : null;
  const mm   = segs !== null ? String(Math.floor(segs / 60)).padStart(2, '0') : null;
  const ss   = segs !== null ? String(segs % 60).padStart(2, '0') : null;
  const urge = segs !== null && segs < 120;

  return (
    <>
      {/* ── LA HOJA: aquí sí va la explicación completa ─────────────────────── */}
      {abierta && (
        // 🔴 LA HOJA SE SALÍA DE LA PANTALLA (German, 24-ago-2026: «se abrió el cuadro de
        // texto y se sale de pantalla, no se puede scrollear ni manipular, por lo tanto no
        // es funcional»). Tenía `p-5` y nada más: sin tope de altura y sin scroll, una promo
        // con descripción larga —o con el bloque de notificaciones dentro— empujaba el botón
        // fuera de la vista y la persona quedaba atrapada, sin poder reclamar ni cerrar.
        //
        // Tres reglas para que no vuelva a pasar:
        //  · `max-h` en dvh (no vh): en el celular la barra del navegador aparece y
        //    desaparece, y con vh la hoja queda más alta que la pantalla real.
        //  · El CUERPO rueda; la CABECERA y los BOTONES quedan fijos. Así el botón de
        //    reclamar y el de cerrar SIEMPRE están a la mano, aunque el texto sea largo.
        //  · Respeto del área segura de abajo, o el botón queda debajo de la barra del
        //    iPhone y no se puede tocar.
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60"
             style={{ padding: '16px', paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
             onClick={() => { setAbierta(null); setUbicacion(''); }}>
          <div className="bg-white rounded-3xl w-full max-w-sm flex flex-col overflow-hidden"
               style={{ maxHeight: 'min(85dvh, calc(100vh - 32px))' }}
               onClick={e => e.stopPropagation()}>
          <div className="overflow-y-auto overscroll-contain px-5 pt-5">
            <p className="text-xs font-bold uppercase tracking-wider text-sp-green mb-1">
              {abierta.origen === 'club' ? t('Hoy en el club')
                : abierta.origen === 'beneficio' ? t('Para ti')
                : abierta.origen === 'botanero' ? t('Liga del viernes')
                : abierta.origen === 'reta_club' ? t('Canchas abiertas')
                : t('Promo del día')}
            </p>
            <p className="text-2xl font-black text-sp-gray leading-tight" style={{ textWrap: 'balance' }}>
              {abierta.titulo}
            </p>
            {/* Las promos del club con BASES las explican en el bloque de abajo (qué es, cuándo, requisitos);
                su descripción corta sólo se queda para las que no traen bases (servidor viejo). */}
            {abierta.descripcion && !(abierta.origen === 'club' && abierta.bases) && (
              <p className="text-[15px] text-gray-600 mt-2 leading-snug">{abierta.descripcion}</p>
            )}
            {/* 🎂 Su cupón de cumpleaños, A LA VISTA (German, 26-nov-2026): para dictarlo en el club o
                sacarlo de aquí; el botón de abajo lo lleva a reservar con este mismo código puesto. */}
            {abierta.dos_canchas && (
              <div className="mt-3 rounded-xl px-4 py-3 text-center" style={{ background: '#f4f4f8' }}>
                <p className="text-xs font-bold uppercase tracking-wide text-gray-400">{t('Tu cupón')}</p>
                <p style={{ fontSize: 24, fontWeight: 900, letterSpacing: '0.12em' }}>{abierta.dos_canchas.codigo}</p>
                {abierta.dos_canchas.hasta && (
                  <p className="text-xs text-gray-500 mt-1">
                    {t('Vale del {desde} al {hasta}', { desde: String(abierta.dos_canchas.desde || '').slice(0, 10), hasta: String(abierta.dos_canchas.hasta).slice(0, 10) })}
                  </p>
                )}
              </div>
            )}
            {/* La hora de JUGAR no es el plazo para RECLAMAR. Confundirlas es como se
                pierde una reserva, así que se dicen por separado y con todas sus letras. */}
            {abierta.hora_desde && !abierta.bases && (
              <p className="text-sm text-gray-500 mt-2 font-semibold">
                🎾 {abierta.hora_hasta
                  ? t('Para jugar de {desde} a {hasta}', { desde: String(abierta.hora_desde).slice(0, 5), hasta: String(abierta.hora_hasta).slice(0, 5) })
                  : t('Para jugar desde las {desde}', { desde: String(abierta.hora_desde).slice(0, 5) })}
              </p>
            )}
            {abierta.precio_preferencial != null && !abierta.dos_canchas && (
              <p className="text-sm text-sp-green mt-1 font-bold">
                {/* Paquete: el total anunciado (cancha + bote), no sólo la cancha. */}
                {t('Precio de la promo: ${precio}', { precio: Math.round(Number(abierta.precio_anunciado ?? abierta.precio_preferencial)) })}
              </p>
            )}

            {/* 📜 LAS BASES (German, 30-nov-2026: «que todas tengan sus bases»): generadas en el servidor de los
                campos reales de la promo — qué da, cuándo, requisitos y reglas del club. */}
            {abierta.bases && (
              <div className="mt-3 rounded-xl px-4 py-3" style={{ background: '#f4f4f8' }}>
                <p className="text-xs font-bold uppercase tracking-wide text-gray-400 mb-1">{t('Bases')}</p>
                <ul className="text-[13px] text-gray-600 leading-snug flex flex-col gap-1">
                  {String(abierta.bases).split('\n').filter(Boolean).map((l, i) => <li key={i}>• {l}</li>)}
                </ul>
              </div>
            )}

            {esLink(abierta) ? null : abierta.bloqueada ? (
              <div className="mt-4">
                <PrenderAvisos compacto motivo={t('Préndelas y reclama: {titulo}.', { titulo: abierta.titulo })} />
              </div>
            ) : abierta.origen === 'club' ? (
              // 🔑 «No reclamable» NO siempre quiere decir «ya cerró». Las promos diarias
              // del club están VIVAS: no hay nada que reclamar porque el motor de descuentos
              // las aplica solo al cobrar. Decirle "ya cerró" a alguien que todavía puede
              // venir por su hamburguesa es correr al cliente con una mentira.
              <p className="text-sm text-gray-600 mt-4 font-semibold">
                {abierta.bases ? t('Se aplica sola al pagar en el club') : (abierta.nota || t('Se aplica sola al pagar en el club'))}
                {!abierta.bases && (abierta.hora_desde || abierta.hora_hasta) && (
                  <span className="block text-gray-400 font-medium mt-1">
                    {t('De {desde} a {hasta}', { desde: String(abierta.hora_desde || '').slice(0, 5), hasta: String(abierta.hora_hasta || '').slice(0, 5) })}
                  </span>
                )}
              </p>
            ) : !abierta.reclamable ? (
              <p className="text-sm text-gray-500 mt-4 font-semibold">
                {t('Ya cerró el plazo de esta promo. Prende las notificaciones y te avisamos la próxima.')}
              </p>
            ) : pideUbicacion(abierta) ? (<>
              {/* Sólo las promos de PEDIDO se entregan en una mesa. Preguntarle "¿dónde
                  estás?" a quien va a rentar cancha es fricción justo al convertir, y el
                  dato no se usa para nada. */}
              <p className="text-xs font-bold uppercase tracking-wide text-gray-400 mt-4 mb-2">{t('¿Dónde estás?')}</p>
              <div className="grid grid-cols-2 gap-2">
                {UBICACIONES.map(u => (
                  <button key={u} onClick={() => setUbicacion(u)}
                    className={`py-2.5 px-2 rounded-xl text-sm font-bold transition-colors ${
                      ubicacion === u ? 'bg-sp-green text-white' : 'bg-gray-100 text-gray-500'}`}>
                    {nombreUbicacion(u)}
                  </button>
                ))}
              </div>
            </>) : null}
            {errorMsg && <p className="text-sm font-semibold text-center mt-3 text-red-500">{errorMsg}</p>}
          </div>

          {/* PIE FIJO. Los botones NO ruedan con el texto: si el cuerpo es largo quedarían
              fuera de la vista y la persona no podría ni reclamar ni cerrar — que es
              exactamente lo que pasaba. */}
          <div className="px-5 pt-3 pb-5 border-t border-gray-100 flex flex-col gap-2 bg-white">
            {esLink(abierta) && (
              <button
                onClick={() => { const u = abierta.url; setAbierta(null); navigate(u); }}
                className="w-full py-3.5 rounded-xl font-black text-[15px] bg-sp-green text-white">
                {abierta.cta || t('Ver más →')}
              </button>
            )}
            {!esLink(abierta) && !abierta.bloqueada && abierta.reclamable && (
              <button
                onClick={() => reclamar(abierta)}
                disabled={reclamando || (pideUbicacion(abierta) && !ubicacion)}
                className={`w-full py-3.5 rounded-xl font-black text-[15px] ${
                  (!pideUbicacion(abierta) || ubicacion) ? 'bg-sp-green text-white' : 'bg-gray-100 text-gray-300'}`}>
                {reclamando ? t('Procesando…')
                  : (pideUbicacion(abierta) && !ubicacion) ? t('Selecciona ubicación')
                  : (abierta.cta || t('Reclamar'))}
              </button>
            )}
            <button onClick={() => { setAbierta(null); setUbicacion(''); }}
              className="w-full py-3 rounded-xl bg-gray-100 text-gray-500 font-bold text-sm">
              {t('Cerrar')}
            </button>
          </div>
          </div>
        </div>
      )}

      {/* ── LA TARJETA: título grande y nada más ────────────────────────────── */}
      <button
        onClick={() => setAbierta(it)}
        style={{
          width: '100%', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit',
          background: 'linear-gradient(135deg,var(--sp-dark-a),var(--sp-dark-b))',
          border: `1px solid rgb(var(--sp-on-dark-rgb) / ${it.reclamable ? '.5' : '.22'})`,
          borderRadius: 18, padding: '16px 18px',
        }}
        className="active:scale-[0.99] transition-transform"
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--sp-on-dark)' }}>
            {it.origen === 'beneficio' ? '🎁 ' + t('Para ti')
              : it.origen === 'botanero' ? '🍻 ' + t('Liga del viernes')
              : it.origen === 'reta_club' ? '🎾 ' + t('Canchas abiertas')
              : it.origen === 'club' ? '🍔 ' + t('Hoy en el club')
              : '⚡ ' + t('Promo del día')}
          </p>
          {segs !== null && (
            <p style={{ fontSize: 15, fontWeight: 900, color: urge ? '#f97316' : 'var(--sp-on-dark)', fontVariantNumeric: 'tabular-nums' }}>
              {mm}:{ss}
            </p>
          )}
        </div>

        <p style={{ color: 'white', fontWeight: 900, fontSize: 23, lineHeight: 1.12, marginTop: 6, textWrap: 'balance' }}>
          {it.titulo}
        </p>

        {/* Una sola línea, y sólo cuando dice algo que el título no. */}
        <p className="text-[13px] font-bold mt-2" style={{ color: it.bloqueada ? '#fbbf24' : 'var(--sp-on-dark)' }}>
          {esLink(it) ? (it.cta || t('Ver más →'))
            : it.bloqueada ? '🔔 ' + t('Prende tus notificaciones')
            : it.reclamable ? t('Ver promo →')
            : it.origen === 'club' ? t('Ver detalle →')
            : t('Ya cerró · ver detalle')}
        </p>

        {/* Puntos: sin esto nadie sabe que hay más de una promo esperando. */}
        {items.length > 1 && (
          <div className="flex gap-1.5 mt-3">
            {items.map((_, n) => (
              <span key={n} style={{
                width: n === i ? 16 : 5, height: 5, borderRadius: 99,
                background: n === i ? 'var(--sp-on-dark)' : 'rgba(255,255,255,.25)',
                transition: 'width .3s',
              }} />
            ))}
          </div>
        )}
      </button>
    </>
  );
}
