// rutasVehiculos.js — El conductor registra su vehículo (US-48).
//   GET   /mis-vehiculos          vehículos del conductor y los tipos permitidos
//   POST  /mis-vehiculos          { tipo, placa, marca?, modelo? } registra un vehículo nuevo
//   PATCH /mis-vehiculos/:id      { tipo?, placa?, marca?, modelo? } corrige uno de sus vehículos
// El vehículo queda en la flota del conductor, así aparece en «Flotas» y en el filtro por tipo de
// vehículo del Historial. Al iniciar un viaje se usa el vehículo elegido o, si no, el último registrado.
// No se borran vehículos: los viajes los referencian.

const express = require('express');
const { z } = require('zod');
const { esUuid } = require('./validaciones');
const { registrarAuditoria, trazaDe } = require('./auditoria');
const { responderError } = require('./manejarError');
const { conductorDelToken } = require('./rutasViaje');

const TIPOS_VEHICULO = ['carro', 'camioneta', 'camión', 'bus', 'buseta', 'moto', 'otro'];
const MAX_VEHICULOS = 5;

const placa = z.string().trim().transform((p) => p.toUpperCase().replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^[A-Z0-9]{5,7}$/, 'La placa debe tener de 5 a 7 letras y números, por ejemplo ABC123'));
const texto = z.string().trim().max(50, 'Máximo 50 caracteres').transform((t) => t || null).nullable().optional();
const esquemaNuevo = z.object({
  tipo: z.enum(TIPOS_VEHICULO, { message: `El tipo debe ser uno de: ${TIPOS_VEHICULO.join(', ')}` }),
  placa,
  marca: texto,
  modelo: texto,
}).strict();
const esquemaEdicion = esquemaNuevo.partial().strict();

const CAMPOS = { id: true, tipo: true, placa: true, marca: true, modelo: true, flota_id: true, fecha_registro: true };

function primerError(r) {
  return r.error.issues[0]?.message || 'Datos inválidos';
}

function crearRutasVehiculos({ prisma, verificarToken }) {
  const router = express.Router();

  const soloConductor = async (req, res, next) => {
    try {
      const conductor = await conductorDelToken(prisma, req.usuario);
      if (!conductor) return res.status(403).json({ error: 'Solo un conductor registra su vehículo aquí' });
      req.conductor = conductor;
      next();
    } catch (error) {
      responderError(res, error);
    }
  };

  router.get('/mis-vehiculos', verificarToken, soloConductor, async (req, res) => {
    try {
      const vehiculos = await prisma.vehiculos.findMany({
        where: { conductor_id: req.conductor.id }, select: CAMPOS, orderBy: { fecha_registro: 'desc' },
      });
      res.json({ vehiculos, tipos: TIPOS_VEHICULO });
    } catch (error) {
      responderError(res, error);
    }
  });

  router.post('/mis-vehiculos', verificarToken, soloConductor, async (req, res) => {
    try {
      const r = esquemaNuevo.safeParse(req.body || {});
      if (!r.success) return res.status(400).json({ error: primerError(r) });
      const cantidad = await prisma.vehiculos.count({ where: { conductor_id: req.conductor.id } });
      if (cantidad >= MAX_VEHICULOS) return res.status(400).json({ error: `Puedes registrar hasta ${MAX_VEHICULOS} vehículos` });
      if (await prisma.vehiculos.findUnique({ where: { placa: r.data.placa } })) {
        return res.status(409).json({ error: `La placa ${r.data.placa} ya está registrada` });
      }
      const ficha = await prisma.conductores.findUnique({ where: { id: req.conductor.id }, select: { flota_id: true } });
      const vehiculo = await prisma.vehiculos.create({
        data: { ...r.data, conductor_id: req.conductor.id, flota_id: ficha?.flota_id || null },
        select: CAMPOS,
      });
      await registrarAuditoria(prisma, req.usuario.id, 'vehiculo_registrado', `${vehiculo.tipo} ${vehiculo.placa}`, {
        entidad: 'vehiculo', entidad_id: vehiculo.id, despues: { tipo: vehiculo.tipo, placa: vehiculo.placa, marca: vehiculo.marca, modelo: vehiculo.modelo }, ...trazaDe(req),
      });
      res.status(201).json(vehiculo);
    } catch (error) {
      responderError(res, error);
    }
  });

  router.patch('/mis-vehiculos/:id', verificarToken, soloConductor, async (req, res) => {
    try {
      if (!esUuid(req.params.id)) return res.status(400).json({ error: 'Vehículo inválido' });
      const actual = await prisma.vehiculos.findUnique({ where: { id: req.params.id }, select: CAMPOS });
      if (!actual) return res.status(404).json({ error: 'Vehículo no encontrado' });
      const propio = await prisma.vehiculos.findFirst({ where: { id: req.params.id, conductor_id: req.conductor.id }, select: { id: true } });
      if (!propio) return res.status(403).json({ error: 'Ese vehículo no es tuyo' });
      const r = esquemaEdicion.safeParse(req.body || {});
      if (!r.success) return res.status(400).json({ error: primerError(r) });
      const cambios = Object.fromEntries(Object.entries(r.data).filter(([k, v]) => v !== undefined && v !== actual[k]));
      if (!Object.keys(cambios).length) return res.status(400).json({ error: 'No hay cambios' });
      if (cambios.placa && await prisma.vehiculos.findUnique({ where: { placa: cambios.placa } })) {
        return res.status(409).json({ error: `La placa ${cambios.placa} ya está registrada` });
      }
      const vehiculo = await prisma.vehiculos.update({ where: { id: actual.id }, data: cambios, select: CAMPOS });
      const antes = Object.fromEntries(Object.keys(cambios).map((k) => [k, actual[k]]));
      await registrarAuditoria(prisma, req.usuario.id, 'vehiculo_editado', `${vehiculo.tipo} ${vehiculo.placa}`, {
        entidad: 'vehiculo', entidad_id: vehiculo.id, antes, despues: cambios, ...trazaDe(req),
      });
      res.json(vehiculo);
    } catch (error) {
      responderError(res, error);
    }
  });

  return router;
}

module.exports = { crearRutasVehiculos, TIPOS_VEHICULO };
