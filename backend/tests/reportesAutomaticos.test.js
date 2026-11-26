// US-31 / US-33 — reportes automáticos: destinatarios, envío y registro de cada envío.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFakePrisma } = require('./fakePrisma');
const { destinatariosReporte, enviarReporteAutomatico } = require('../src/reportesAutomaticos');

// El fake no ejecuta SQL: devolvemos filas vacías para las consultas del resumen.
function prismaConUsuarios(usuarios) {
  const prisma = crearFakePrisma();
  prisma.$queryRawUnsafe = async (sql) => (/COUNT\(DISTINCT r\.id\)/.test(sql) ? [{ recorridos: 3, conductores_activos: 2 }] : []);
  usuarios.forEach((u) => prisma.tablas.usuarios.push({ id: `u-${prisma.tablas.usuarios.length}`, activo: true, recibir_reportes: false, ...u }));
  return prisma;
}

test('solo reciben el reporte los gerentes/administradores activos que lo pidieron', async () => {
  const prisma = prismaConUsuarios([
    { correo: 'gerente@test.co', rol: 'gerente', recibir_reportes: true },
    { correo: 'admin@test.co', rol: 'admin', recibir_reportes: true },
    { correo: 'nolopidio@test.co', rol: 'gerente', recibir_reportes: false },
    { correo: 'super@test.co', rol: 'supervisor', recibir_reportes: true },
    { correo: 'inactivo@test.co', rol: 'gerente', recibir_reportes: true, activo: false },
  ]);
  assert.deepEqual(await destinatariosReporte(prisma), ['gerente@test.co', 'admin@test.co']);
});

test('sin SMTP se registra el envío como smtp_no_configurado (y en auditoría)', async () => {
  const prisma = prismaConUsuarios([{ correo: 'gerente@test.co', rol: 'gerente', recibir_reportes: true }]);
  const r = await enviarReporteAutomatico(prisma, { transporte: null });
  assert.equal(r.estado, 'smtp_no_configurado');
  assert.equal(prisma.tablas.envios_reporte.length, 1);
  assert.equal(prisma.tablas.envios_reporte[0].estado, 'smtp_no_configurado');
  assert.ok(prisma.tablas.auditoria.some((a) => a.accion === 'envio_reporte'));
});

test('sin destinatarios no se envía correo y queda registrado', async () => {
  const prisma = prismaConUsuarios([{ correo: 'gerente@test.co', rol: 'gerente', recibir_reportes: false }]);
  let enviados = 0;
  const r = await enviarReporteAutomatico(prisma, { transporte: { sendMail: async () => { enviados++; } } });
  assert.equal(r.estado, 'sin_destinatarios');
  assert.equal(enviados, 0);
  assert.equal(prisma.tablas.envios_reporte[0].estado, 'sin_destinatarios');
});

test('envía PDF y Excel adjuntos a los suscritos y registra el envío', async () => {
  const prisma = prismaConUsuarios([{ correo: 'gerente@test.co', rol: 'gerente', recibir_reportes: true }]);
  const correos = [];
  const r = await enviarReporteAutomatico(prisma, { transporte: { sendMail: async (m) => correos.push(m) }, origen: 'manual' });
  assert.equal(r.estado, 'enviado');
  assert.equal(correos.length, 1);
  assert.equal(correos[0].to, 'gerente@test.co');
  assert.deepEqual(correos[0].attachments.map((a) => a.filename.split('.').pop()), ['pdf', 'xlsx']);
  assert.ok(correos[0].attachments[0].content.subarray(0, 4).toString() === '%PDF');
  assert.equal(prisma.tablas.envios_reporte[0].origen, 'manual');
});

test('un fallo del correo no rompe nada: queda como error', async () => {
  const prisma = prismaConUsuarios([{ correo: 'gerente@test.co', rol: 'gerente', recibir_reportes: true }]);
  const r = await enviarReporteAutomatico(prisma, { transporte: { sendMail: async () => { throw new Error('SMTP caído'); } } });
  assert.equal(r.estado, 'error');
  assert.match(prisma.tablas.envios_reporte[0].detalle, /SMTP caído/);
});
