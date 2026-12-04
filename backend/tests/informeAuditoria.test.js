// Informe de auditoría a pedido: reglas fijas sobre datos reales, redacción de la IA solo con esos
// datos y plantillas de Word y Excel llenas sin marcadores pendientes.

const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { crearFakePrisma } = require('./fakePrisma');
const { crearApp, levantar, tokenDe, pedir } = require('./helpers');
const { verificarToken } = require('../src/middlewareAuth');
const { verificarRol } = require('../src/middlewareRol');
const { crearRutasAuditoria } = require('../src/rutasAuditoria');
const { construirInforme, evaluar, redactar, recopilarDatos } = require('../src/informeAuditoria');
const { llenarWord, llenarExcel, marcadoresPendientes, textoDe } = require('../src/plantillasAuditoria');

const ADMIN = 'a0000001-0000-4000-8000-000000000001';
const VIAJE = 'b0000001-0000-4000-8000-000000000001';
const hace = (h) => new Date(Date.now() - h * 3600e3);

function sembrar() {
  const p = crearFakePrisma();
  p.tablas.usuarios.push({ id: ADMIN, nombre: 'Ana Admin', correo: 'ana@prueba.test', rol: 'administrador', activo: true });
  p.tablas.recorridos.push({ id: VIAJE, conductor_id: null, fecha_inicio: hace(30) });
  const a = (x) => p.tablas.auditoria.push({ id: `${p.tablas.auditoria.length + 1}`, fecha: hace(5), usuario_id: ADMIN, detalle: null, ...x });
  a({ accion: 'viaje_editado', entidad: 'recorrido', entidad_id: VIAJE, rol: 'gerente', ip: '10.0.0.1', motivo: 'Corrección del conductor', antes: { notas: null }, despues: { notas: 'x' } });
  a({ accion: 'viaje_editado', entidad: 'recorrido', entidad_id: VIAJE, rol: 'gerente', ip: null, motivo: null, antes: { notas: 'x' }, despues: { notas: 'y' } });
  a({ accion: 'umbral_modificado', entidad: 'umbral', rol: 'administrador', ip: '10.0.0.1', motivo: 'Ajuste de campo', antes: { clave: 'LIMITE_VELOCIDAD', valor: 80 }, despues: { clave: 'LIMITE_VELOCIDAD', valor: 85 }, impacto: { cuenta: { correo: 'ana@prueba.test' } } });
  for (let i = 0; i < 3; i++) a({ accion: 'umbral_intento_denegado', rol: 'supervisor', impacto: { codigo_http: 403, cuenta: { correo: 'sara@prueba.test' } } });
  p.tablas.incidentes.push({ id: 'i1', fecha: hace(4), recorrido_id: VIAJE, umbral_aplicado: { valores: {} } }, { id: 'i2', fecha: hace(4), recorrido_id: VIAJE });
  // Fuera del periodo: no debe contarse.
  a({ accion: 'viaje_editado', fecha: hace(24 * 40), entidad: 'recorrido', entidad_id: VIAJE, rol: 'gerente' });
  return p;
}

test('evaluación con reglas fijas: controles, hallazgos ordenados por severidad, riesgos y acciones', async () => {
  const p = sembrar();
  const datos = await recopilarDatos(p, { desde: hace(48), hasta: new Date() });
  assert.equal(datos.cambios_viaje.length, 2, 'solo los cambios del periodo');
  const ev = evaluar(datos, { auditor: 'Ana Admin (administrador)', emision: new Date() });
  const r = Object.fromEntries(ev.controles.map((c) => [c.id, c.resultado]));
  assert.deepEqual(r, {
    'CTL-001': 'No cumple', 'CTL-002': 'No aplica', 'CTL-003': 'No aplica', 'CTL-004': 'Cumple',
    'CTL-005': 'Cumple', 'CTL-006': 'Cumple parcialmente', 'CTL-007': 'No aplica', 'CTL-008': 'Cumple',
  });
  assert.deepEqual(ev.hallazgos.map((h) => [h.id, h.severidad]), [['HAL-001', 'Moderada'], ['HAL-002', 'Moderada'], ['HAL-003', 'Leve']]);
  assert.match(ev.hallazgos[1].condicion, /s\*\*\*@prueba\.test \(3\)/, 'el correo sale enmascarado');
  assert.equal(ev.riesgos.length, 3);
  assert.equal(ev.riesgos[0].puntaje, 9);
  assert.equal(ev.acciones[2].prioridad, 'Baja');
  assert.equal(ev.opinion, 'Satisfactoria con observaciones');
  assert.equal(ev.resumen.pct_cumplimiento, 60); // 3 «Cumple» de 5 aplicables
  // Cada evidencia citada existe en el índice de evidencias.
  const ids = new Set(ev.evidencias.map((e) => e.id));
  for (const x of [...ev.controles, ...ev.hallazgos]) for (const e of x.evidencia.split(', ')) assert.ok(ids.has(e), e);
});

test('la IA solo redacta: se ignoran hallazgos inventados y no cambian severidades ni opinión', async () => {
  const p = sembrar();
  const datos = await recopilarDatos(p, { desde: hace(48), hasta: new Date() });
  const ev = evaluar(datos, { auditor: 'Ana', emision: new Date() });
  const anterior = { ...process.env };
  process.env.GEMINI_API_KEY = 'clave-de-prueba';
  process.env.IA_PROVEEDOR = 'gemini';
  let prompt = '';
  const fetchImpl = async (_url, opciones) => {
    prompt = JSON.parse(opciones.body).contents[0].parts[0].text;
    const respuesta = {
      conclusion_general: 'Conclusión redactada.', justificacion_opinion: 'Justificación.',
      hallazgos: [{ id: 'HAL-001', causa: 'Registros anteriores a la regla.', efecto_riesgo: 'Menos trazabilidad.', recomendacion: 'Revisar.', accion_correctiva: 'Completar la traza.' },
        { id: 'HAL-999', causa: 'Inventado', efecto_riesgo: 'x', recomendacion: 'x', accion_correctiva: 'x' }],
      conclusiones: ['Una', 'Dos', 'Tres', 'Cuatro'], recomendaciones: ['R1'],
    };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(respuesta) }] } }] }) };
  };
  try {
    const t = await redactar(datos, ev, { fetchImpl });
    assert.equal(t.fuente, 'gemini');
    assert.equal(t.conclusion_general, 'Conclusión redactada.');
    assert.deepEqual(t.hallazgos.map((h) => h.id), ['HAL-001', 'HAL-002', 'HAL-003'], 'HAL-999 se descarta');
    assert.equal(t.hallazgos[0].accion_correctiva, 'Completar la traza.');
    assert.equal(t.hallazgos[1].causa, 'No evidenciado en los registros del periodo.', 'lo que la IA no devolvió queda con la redacción fija');
    assert.equal(t.conclusiones.length, 3, 'máximo 3 conclusiones');
    assert.match(prompt, /EXCLUSIVAMENTE los datos/);
    assert.ok(!prompt.includes('sara@prueba.test'), 'la IA no recibe correos completos');
  } finally {
    process.env = anterior;
  }
});

test('las plantillas quedan llenas: sin marcadores, sin la guía ni las notas para la IA, y el Excel con sus datos', async () => {
  process.env.IA_PROVEEDOR = 'formula';
  const p = sembrar();
  const inf = await construirInforme(p, { desde: hace(48), hasta: new Date(), codigo: 'AUD-2026-007', auditor: 'Ana Admin (administrador)', responsableArea: 'Equipo de desarrollo', productOwner: 'Geraldine' });
  const word = await llenarWord(inf);
  assert.deepEqual(await marcadoresPendientes(word), []);
  const texto = textoDe(await (await JSZip.loadAsync(word)).file('word/document.xml').async('string'));
  assert.ok(!texto.includes('GUÍA DE USO') && !texto.includes('INSTRUCCIÓN PARA LA IA'));
  for (const s of ['AUD-2026-007', 'HAL-001', 'CTL-008', 'EVD-007', 'ACC-003', 'Satisfactoria con observaciones', '6.1 HAL-001']) assert.ok(texto.includes(s), s);

  const excel = await JSZip.loadAsync(await llenarExcel(inf));
  const hoja = async (n) => excel.file(`xl/worksheets/sheet${n}.xml`).async('string');
  assert.match(await hoja(2), /AUD-2026-007/, 'Datos_Auditoria');
  const hallazgos = await hoja(6);
  assert.match(hallazgos, /<c r="A6"[^>]*t="inlineStr"><is><t xml:space="preserve">HAL-001<\/t>/);
  assert.match(hallazgos, /<c r="E8"[^>]*><is><t xml:space="preserve">Leve<\/t>/);
  const riesgos = await hoja(7);
  assert.match(riesgos, /<c r="D6"[^>]*><v>3<\/v>/);
  assert.match(riesgos, /<c r="F6"[^>]*>\s*<f>/, 'la fórmula de puntaje se conserva');
});

test('POST /auditoria/informe: solo administrador, valida el periodo, devuelve Word y Excel y queda auditado', async () => {
  process.env.IA_PROVEEDOR = 'formula';
  const p = sembrar();
  const { url, cerrar } = await levantar(crearApp(crearRutasAuditoria({ prisma: p, verificarToken, verificarRol })));
  try {
    const admin = tokenDe('administrador', ADMIN);
    const hoy = new Date().toISOString().slice(0, 10);
    assert.equal((await pedir(url, '/auditoria/informe', { metodo: 'POST', token: tokenDe('gerente'), cuerpo: { desde: hoy, hasta: hoy } })).status, 403);
    assert.equal((await pedir(url, '/auditoria/informe', { metodo: 'POST', token: admin, cuerpo: { desde: 'ayer', hasta: hoy } })).status, 400);
    assert.equal((await pedir(url, '/auditoria/informe', { metodo: 'POST', token: admin, cuerpo: { desde: '2026-12-31', hasta: '2026-01-01' } })).status, 400);
    assert.equal((await pedir(url, '/auditoria/informe', { metodo: 'POST', token: admin, cuerpo: { desde: '2024-01-01', hasta: '2026-01-01' } })).status, 400);

    const desde = hace(72).toISOString().slice(0, 10);
    const r = await pedir(url, '/auditoria/informe', { metodo: 'POST', token: admin, cuerpo: { desde, hasta: hoy } });
    assert.equal(r.status, 200);
    assert.match(r.json.codigo, /^AUD-\d{4}-001$/);
    assert.equal(r.json.redaccion, 'reglas');
    assert.deepEqual(r.json.marcadores_sin_llenar, []);
    assert.deepEqual(r.json.archivos.map((a) => a.nombre), [`Informe_Auditoria_${r.json.codigo}.docx`, `Auditoria_${r.json.codigo}.xlsx`]);
    for (const a of r.json.archivos) assert.ok((await JSZip.loadAsync(Buffer.from(a.base64, 'base64'))).file('[Content_Types].xml'));
    const aud = p.tablas.auditoria.find((x) => x.accion === 'generar_informe_auditoria');
    assert.equal(aud.impacto.codigo, r.json.codigo);
    const otro = await pedir(url, '/auditoria/informe', { metodo: 'POST', token: admin, cuerpo: { desde, hasta: hoy } });
    assert.match(otro.json.codigo, /-002$/, 'código consecutivo');
  } finally {
    await cerrar();
  }
});
