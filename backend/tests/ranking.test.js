// US-30 / US-33 — ranking y tendencias de riesgo por conductor.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calcularPuntajeRiesgo,
  categoriaRiesgo,
  calcularTendencia,
  construirRanking,
  listaPeriodos,
} = require('../src/ranking');

const AHORA = new Date('2026-11-26T15:00:00Z'); // jueves

test('puntaje 0 para un conductor sin excesos, frenadas ni incidentes', () => {
  const r = calcularPuntajeRiesgo([{ lecturas: 50, excesos: 0, frenadas: 0, incidentes: 0, incidentes_altos: 0 }]);
  assert.equal(r.puntaje, 0);
  assert.equal(r.nivel_seguridad_promedio, 100);
});

test('el puntaje combina conducción (70 %) e incidentes por recorrido (tope 30)', () => {
  // nivel = 100 - 5*2 - 10*3 = 60 → (100-60)*0.7 = 28; incidentes 2/1*10 + 1/1*5 = 25 → 53
  const r = calcularPuntajeRiesgo([{ lecturas: 40, excesos: 2, frenadas: 3, incidentes: 2, incidentes_altos: 1 }]);
  assert.equal(r.puntaje, 53);
  assert.equal(categoriaRiesgo(r.puntaje), 'medio');
  // muchos incidentes: la parte de incidentes no pasa de 30
  const tope = calcularPuntajeRiesgo([{ lecturas: 10, excesos: 0, frenadas: 0, incidentes: 20, incidentes_altos: 20 }]);
  assert.equal(tope.puntaje, 30);
});

test('sin recorridos no hay puntaje; recorridos sin lecturas solo cuentan incidentes', () => {
  assert.equal(calcularPuntajeRiesgo([]), null);
  const r = calcularPuntajeRiesgo([{ lecturas: 0, excesos: 0, frenadas: 0, incidentes: 1, incidentes_altos: 0 }]);
  assert.equal(r.puntaje, 10);
  assert.equal(r.nivel_seguridad_promedio, null);
});

test('categorías de riesgo', () => {
  assert.equal(categoriaRiesgo(null), 'sin_datos');
  assert.equal(categoriaRiesgo(10), 'bajo');
  assert.equal(categoriaRiesgo(30), 'medio');
  assert.equal(categoriaRiesgo(60), 'alto');
});

test('tendencia compara los dos últimos periodos con datos', () => {
  assert.deepEqual(calcularTendencia([{ puntaje: 20 }, { puntaje: null }, { puntaje: 40 }]), { tendencia: 'empeora', cambio: 20 });
  assert.deepEqual(calcularTendencia([{ puntaje: 40 }, { puntaje: 30 }]), { tendencia: 'mejora', cambio: -10 });
  assert.deepEqual(calcularTendencia([{ puntaje: 40 }, { puntaje: 42 }]), { tendencia: 'estable', cambio: 2 });
  assert.deepEqual(calcularTendencia([{ puntaje: 40 }]), { tendencia: 'sin_datos', cambio: null });
});

test('periodos semanales empiezan en lunes y mensuales el día 1', () => {
  assert.deepEqual(listaPeriodos('semana', 3, AHORA), ['2026-11-09', '2026-11-16', '2026-11-23']);
  assert.deepEqual(listaPeriodos('mes', 3, AHORA), ['2026-09-01', '2026-10-01', '2026-11-01']);
});

test('construirRanking ordena de mayor a menor riesgo y arma la serie por periodo', () => {
  const filas = [
    // Ana: prudente las dos semanas
    { conductor_id: 'a', conductor: 'Ana', periodo: '2026-11-17T10:00:00Z', lecturas: 30, excesos: 0, frenadas: 0, incidentes: 0, incidentes_altos: 0 },
    { conductor_id: 'a', conductor: 'Ana', periodo: '2026-11-24T10:00:00Z', lecturas: 30, excesos: 1, frenadas: 0, incidentes: 0, incidentes_altos: 0 },
    // Beto: empeora la última semana
    { conductor_id: 'b', conductor: 'Beto', periodo: '2026-11-18T10:00:00Z', lecturas: 30, excesos: 1, frenadas: 0, incidentes: 0, incidentes_altos: 0 },
    { conductor_id: 'b', conductor: 'Beto', periodo: '2026-11-25T10:00:00Z', lecturas: 30, excesos: 2, frenadas: 4, incidentes: 2, incidentes_altos: 1 },
    // Fuera de la ventana: no cuenta
    { conductor_id: 'c', conductor: 'Carla', periodo: '2026-01-05T10:00:00Z', lecturas: 30, excesos: 9, frenadas: 9, incidentes: 9, incidentes_altos: 9 },
  ];
  const r = construirRanking(filas, { periodo: 'semana', periodos: 2, ahora: AHORA });
  assert.deepEqual(r.periodos, ['2026-11-16', '2026-11-23']);
  assert.equal(r.ranking.length, 2);
  assert.equal(r.ranking[0].conductor, 'Beto');
  assert.equal(r.ranking[0].posicion, 1);
  assert.equal(r.ranking[0].tendencia, 'empeora');
  assert.equal(r.ranking[1].conductor, 'Ana');
  assert.equal(r.ranking[1].tendencia, 'estable');
  assert.equal(r.ranking[0].serie.length, 2);
  assert.ok(r.ranking[0].serie[1].puntaje > r.ranking[0].serie[0].puntaje);
});
