// Ruleta "Tu entrevista tiene premio navideño" · API en Netlify Functions + Netlify Blobs
// Rutas:  GET  /api/estado          → entrevistas hechas y unidades que quedan (sin datos personales)
//         POST /api/acceso          → comprueba el código de la entrevistadora
//         POST /api/girar           → registra a la persona y sortea su premio en el servidor
//         POST /api/admin           → listado y gestión (contraseña de administración)
import { getStore } from '@netlify/blobs';
import { randomInt, randomUUID } from 'node:crypto';

export const config = { path: '/api/*' };

const PLAZAS = 10; // personas entrevistadas
const PREMIOS = [
  { id: 'gorro', label: 'Gorro de Navidad', total: 10 },
  { id: 's10', label: 'Cheque Sporttia de 10 €', total: 3 },
  { id: 's20', label: 'Cheque Sporttia de 20 €', total: 1 },
  { id: 'gmotion', label: 'Revisión de coche G-Motion', total: 5 },
];
// Claves: configúralas en Netlify › Environment variables. Si no existen, se usan estas.
const CODIGO = () => process.env.CODIGO_ENTREVISTA || 'Navidad5K';
const ADMIN = () => process.env.ADMIN_PASSWORD || 'PapaNoel2026';

const store = () => globalThis.__ruletaStore || getStore({ name: 'ruleta-entrevistas', consistency: 'strong' });
const KEY = 'datos';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (msg, status = 400) => json({ ok: false, error: msg }, status);
const norm = s => String(s ?? '').trim().replace(/\s+/g, ' ');
const telKey = s => String(s ?? '').replace(/\D/g, '').replace(/^(0034|34)(?=\d{9}$)/, '');

async function load() { return (await store().get(KEY, { type: 'json' })) || { jugadas: [] }; }
async function save(d) { await store().setJSON(KEY, d); }
function stock(d) {
  return PREMIOS.map(p => ({ id: p.id, label: p.label, total: p.total, quedan: p.total - d.jugadas.filter(j => j.premio === p.id).length }));
}
function publico(d) { return { ok: true, plazas: PLAZAS, jugadas: d.jugadas.length, stock: stock(d) }; }

export default async (req) => {
  const ruta = new URL(req.url).pathname.replace(/^\/(api|\.netlify\/functions\/api)\/?/, '');
  try {
    if (req.method === 'GET' && ruta === 'estado') return json(publico(await load()));
    if (req.method !== 'POST') return fail('Ruta no encontrada', 404);
    const body = await req.json().catch(() => ({}));

    if (ruta === 'acceso') return body.codigo === CODIGO() ? json({ ok: true }) : fail('Código incorrecto', 401);

    if (ruta === 'girar') {
      if (body.codigo !== CODIGO()) return fail('El código de entrevista no es válido. Vuelve a introducirlo.', 401);
      const nombre = norm(body.nombre), apellidos = norm(body.apellidos), email = norm(body.email).toLowerCase(), telefono = norm(body.telefono);
      if (nombre.length < 2 || apellidos.length < 2) return fail('Escribe el nombre y los apellidos.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail('El correo no parece correcto. Revísalo.');
      if (telKey(telefono).length < 9) return fail('El teléfono necesita al menos 9 cifras.');
      if (!body.acepta) return fail('Hace falta aceptar el uso de los datos para poder avisar del premio.');
      const d = await load();
      if (d.jugadas.length >= PLAZAS) return fail(`Ya se han hecho las ${PLAZAS} entrevistas con premio.`, 409);
      if (d.jugadas.some(j => telKey(j.telefono) === telKey(telefono) || j.email === email)) return fail('Esta persona ya ha girado la ruleta.', 409);
      const disp = stock(d).filter(p => p.quedan > 0);
      if (!disp.length) return fail('No quedan premios.', 409);
      // Sorteo ponderado por las unidades que quedan de cada premio
      let r = randomInt(disp.reduce((s, p) => s + p.quedan, 0)), premio = disp[0];
      for (const p of disp) { if (r < p.quedan) { premio = p; break; } r -= p.quedan; }
      const jugada = { id: randomUUID(), n: d.jugadas.length + 1, fecha: new Date().toISOString(), nombre, apellidos, email, telefono, premio: premio.id, contactado: false, entregado: false };
      d.jugadas.push(jugada);
      await save(d);
      return json({ ok: true, premio: { id: premio.id, label: premio.label }, n: jugada.n, ...publico(d) });
    }

    if (ruta === 'admin') {
      if (body.password !== ADMIN()) return fail('Contraseña incorrecta', 401);
      const d = await load();
      const acc = body.accion || 'listar';
      if (acc === 'marcar') {
        const j = d.jugadas.find(x => x.id === body.id);
        if (!j || !['contactado', 'entregado'].includes(body.campo)) return fail('No encontrado', 404);
        j[body.campo] = !!body.valor; await save(d);
      } else if (acc === 'borrar') {
        const i = d.jugadas.findIndex(x => x.id === body.id);
        if (i < 0) return fail('No encontrado', 404);
        d.jugadas.splice(i, 1); d.jugadas.forEach((x, k) => { x.n = k + 1; }); await save(d);
      } else if (acc === 'reiniciar') {
        if (body.confirmar !== 'REINICIAR') return fail('Escribe REINICIAR para confirmar.');
        d.jugadas = []; await save(d);
      }
      return json({ ...publico(d), premios: PREMIOS, lista: d.jugadas });
    }
    return fail('Ruta no encontrada', 404);
  } catch (e) {
    return fail('Error del servidor: ' + (e?.message || e), 500);
  }
};
