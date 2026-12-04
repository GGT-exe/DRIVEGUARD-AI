// plantillasAuditoria.js
// Llena las plantillas de auditoría de DriveGuard-AI (backend/plantillas/) con un informe de
// informeAuditoria.js, siguiendo sus reglas: no se cambian títulos, orden de secciones ni columnas;
// se duplican filas y el bloque de hallazgo; se borran la guía y las notas «Instrucción para la IA»;
// no queda ningún {{marcador}}.

const path = require('path');
const fs = require('fs');
const JSZip = require('jszip');
const { fechaCo } = require('./informeAuditoria');

const CARPETA = path.join(__dirname, '..', 'plantillas');
const PLANTILLA_WORD = path.join(CARPETA, 'Plantilla_Informe_Auditoria_DriveGuard-AI.docx');
const PLANTILLA_EXCEL = path.join(CARPETA, 'Plantilla_Auditoria_DriveGuard-AI.xlsx');

const pct = (v) => (v === null || v === undefined ? 'No aplica' : String(v).replace('.', ','));

// =====================================================================
// Excel (se edita el XML de cada hoja: ExcelJS no abre la plantilla por sus dibujos, y así se
// conservan intactos las listas desplegables, las fórmulas, los estilos y los dibujos)
// =====================================================================
const COLUMNAS_LETRA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const decodificar = (s) => String(s).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// Número de serie de Excel (días desde 1899-12-30) del día en Colombia.
function serialExcel(d) {
  const [dia, mes, anio] = fechaCo(d).split('/').map(Number);
  return Math.round((Date.UTC(anio, mes - 1, dia) - Date.UTC(1899, 11, 30)) / 86400000);
}

function celdaXml(ref, estilo, valor) {
  const s = estilo ? ` s="${estilo}"` : '';
  if (valor === null || valor === undefined || valor === '') return `<c r="${ref}"${s}/>`;
  if (valor instanceof Date) return `<c r="${ref}"${s}><v>${serialExcel(valor)}</v></c>`;
  if (typeof valor === 'number') return `<c r="${ref}"${s}><v>${valor}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(valor)}</t></is></c>`;
}

/** Escribe valores en celdas de una hoja: { 'C6': 'texto', ... }. No toca celdas con fórmula. */
function escribirCeldas(hojaXml, valores) {
  let xml = hojaXml;
  for (const [ref, valor] of Object.entries(valores)) {
    const fila = Number(ref.replace(/^[A-Z]+/, ''));
    const reCelda = new RegExp(`<c r="${ref}"(?=[\\s>/])([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`);
    const m = reCelda.exec(xml);
    if (m) {
      if (/<f[\s>]/.test(m[2] || '')) continue; // fórmula de la plantilla
      const estilo = (/\ss="(\d+)"/.exec(m[1]) || [])[1];
      xml = xml.slice(0, m.index) + celdaXml(ref, estilo, valor) + xml.slice(m.index + m[0].length);
      continue;
    }
    // La celda no existe: se agrega a su fila (o se crea la fila) en orden de columna.
    const reFila = new RegExp(`<row r="${fila}"(?=[\\s>])[^>]*?(?:/>|>([\\s\\S]*?)</row>)`);
    const f = reFila.exec(xml);
    const nueva = celdaXml(ref, null, valor);
    if (f) {
      const abre = f[0].endsWith('/>') ? f[0].replace(/\/>$/, '>') : f[0].slice(0, f[0].indexOf('>') + 1);
      const contenido = f[1] || '';
      const col = (r) => COLUMNAS_LETRA.indexOf(r.replace(/\d+$/, ''));
      const celdas = contenido.match(/<c r="[A-Z]+\d+"[\s\S]*?(?:\/>|<\/c>)/g) || [];
      const pos = celdas.findIndex((c) => col(/r="([A-Z]+\d+)"/.exec(c)[1]) > col(ref));
      if (pos >= 0) celdas.splice(pos, 0, nueva); else celdas.push(nueva);
      xml = xml.slice(0, f.index) + `${abre}${celdas.join('')}</row>` + xml.slice(f.index + f[0].length);
    } else {
      xml = xml.replace('</sheetData>', `<row r="${fila}">${nueva}</row></sheetData>`);
    }
  }
  return xml;
}

async function llenarExcel(inf) {
  const zip = await JSZip.loadAsync(fs.readFileSync(PLANTILLA_EXCEL));
  const libro = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const rutaHoja = (nombre) => {
    const rid = new RegExp(`<sheet[^>]*name="${nombre}"[^>]*r:id="([^"]+)"`).exec(libro)?.[1];
    const destino = new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1]
      || new RegExp(`<Relationship[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1];
    return destino.replace(/^\//, '').replace(/^(?!xl\/)/, 'xl/');
  };
  const editar = async (nombre, valores) => {
    const ruta = rutaHoja(nombre);
    zip.file(ruta, escribirCeldas(await zip.file(ruta).async('string'), valores));
  };

  // Datos_Auditoria: columna C según la etiqueta de la columna A.
  const porEtiqueta = {
    'Código de auditoría': inf.codigo,
    'Título de la auditoría': inf.titulo,
    'Tipo de auditoría': inf.tipo,
    'Objeto auditado': inf.objeto,
    'Área / proceso auditado': inf.area,
    'Responsable del área auditada': inf.responsable_area,
    'Auditor líder': inf.auditor,
    'Equipo auditor': inf.equipo,
    'Inicio del periodo auditado': inf.desde,
    'Fin del periodo auditado': inf.hasta,
    'Fecha de emisión del informe': inf.emision,
    'Versión del informe': inf.version,
    'Clasificación de la información': inf.clasificacion,
    'Estado de la auditoría': inf.estado,
    'Objetivo general': inf.objetivo_general,
    'Objetivos específicos': inf.objetivos.join('\n'),
    'Alcance · incluye': inf.alcance_incluye,
    'Alcance · no incluye': inf.alcance_excluye,
    Limitaciones: inf.limitaciones,
    'Criterios aplicados (resumen)': inf.criterios.map((c) => `${c.id} ${c.criterio}`).join('\n'),
  };
  const rutaDatos = rutaHoja('Datos_Auditoria');
  const hojaDatos = await zip.file(rutaDatos).async('string');
  const valoresDatos = {};
  for (const m of hojaDatos.matchAll(/<c r="A(\d+)"[^>]*t="inlineStr"[^>]*><is><t[^>]*>([^<]*)<\/t><\/is><\/c>/g)) {
    const etiqueta = decodificar(m[2]).trim();
    if (etiqueta in porEtiqueta) valoresDatos[`C${m[1]}`] = porEtiqueta[etiqueta];
  }
  zip.file(rutaDatos, escribirCeldas(hojaDatos, valoresDatos));

  // Hojas de registros: una fila por elemento desde la fila 6; null = columna con fórmula.
  const tabla = (filas, columnas) => {
    const v = {};
    filas.forEach((f, i) => columnas.forEach((col, c) => {
      if (col === null) return;
      v[`${COLUMNAS_LETRA[c]}${6 + i}`] = typeof col === 'function' ? col(f) : f[col];
    }));
    return v;
  };
  const relacionadas = (e) => inf.controles.filter((c) => c.evidencia.includes(e.id)).map((c) => c.id)
    .concat(inf.hallazgos.filter((h) => h.evidencia.includes(e.id)).map((h) => h.id)).join(', ') || '—';
  await editar('Plan_Auditoria', tabla(inf.plan, ['id', 'area', 'objetivo', 'procedimiento', 'tecnica', 'criterio', 'responsable', 'fecha_prevista', 'fecha_real', 'estado', 'resultado']));
  await editar('Controles', tabla(inf.controles, ['id', 'dominio', 'control', 'criterio', 'resultado', 'evidencia', 'hallazgo', 'observacion']));
  await editar('Evidencias', tabla(inf.evidencias, ['id', 'descripcion', 'tipo', 'ubicacion', () => inf.emision, () => inf.auditor, relacionadas, () => `Informe ${inf.codigo}`]));
  await editar('Hallazgos', tabla(inf.hallazgos, ['id', 'titulo', 'area', 'tipo', 'severidad', 'condicion', 'criterio', 'causa', 'efecto_riesgo', 'evidencia', 'recomendacion', 'responsable', 'fecha_compromiso', 'estado']));
  await editar('Matriz_Riesgos', tabla(inf.riesgos, ['id', (r) => `Si no se atiende ${r.hallazgo}, la trazabilidad de los datos de conducción se debilita.`, 'hallazgo', 'probabilidad', 'impacto', null, null, 'control_existente', 'tratamiento', 'responsable']));
  await editar('Plan_Accion', tabla(inf.acciones, ['id', 'hallazgo', 'accion', 'responsable', 'fecha_compromiso', 'prioridad', 'estado']));

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// =====================================================================
// Word (XML de word/document.xml)
// =====================================================================
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const textoDe = (xml) => (xml.match(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Divide un fragmento en sus elementos de primer nivel de la etiqueta dada (w:p, w:tbl, w:tr, w:tc). */
function elementos(xml, etiquetas) {
  const salida = [];
  const apertura = new RegExp(`<(${etiquetas.join('|')})(?=[\\s>/])`, 'g');
  let i = 0;
  while (true) {
    apertura.lastIndex = i;
    const m = apertura.exec(xml);
    if (!m) { salida.push({ tipo: 'texto', xml: xml.slice(i) }); break; }
    if (m.index > i) salida.push({ tipo: 'texto', xml: xml.slice(i, m.index) });
    const tag = m[1];
    const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*?(/?)>`, 'g');
    re.lastIndex = m.index;
    let profundidad = 0;
    let fin = xml.length;
    let t;
    while ((t = re.exec(xml))) {
      if (!t[1] && !t[2]) profundidad++;
      else if (t[1]) profundidad--;
      else if (t[2] && profundidad === 0) { fin = re.lastIndex; break; }
      if (profundidad === 0) { fin = re.lastIndex; break; }
    }
    salida.push({ tipo: tag, xml: xml.slice(m.index, fin) });
    i = fin;
  }
  return salida;
}
const unir = (lista) => lista.map((e) => e.xml).join('');

// rPr de un run marcador sin el resaltado amarillo de la plantilla.
const limpiarRPr = (rpr) => rpr.replace(/<w:shd [^>]*\/>/g, '').replace(/<w:color w:val="6B4E00"\/>/g, '').replace(/IBM Plex Mono/g, 'IBM Plex Sans');

/** Pone un texto (con saltos de línea) en un párrafo, conservando su formato. */
function ponerTextoParrafo(pXml, texto) {
  const runs = pXml.match(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g) || [];
  const conTexto = runs.filter((r) => /<w:t[\s>]/.test(r));
  const lineas = String(texto ?? '').split('\n').map(esc);
  const contenido = `<w:t xml:space="preserve">${lineas.join('</w:t><w:br/><w:t xml:space="preserve">')}</w:t>`;
  if (!conTexto.length) {
    return pXml.replace(/<\/w:p>$/, `<w:r>${contenido}</w:r></w:p>`);
  }
  // Formato: el del primer run que no es marcador ni pista; si no hay, el del marcador sin resaltado.
  const normal = conTexto.find((r) => !/\{\{/.test(textoDe(r)) && !/^\s{2,}\(/.test(textoDe(r)));
  const base = normal || conTexto[0];
  const rpr = (base.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
  const nuevo = `<w:r>${normal ? rpr : limpiarRPr(rpr)}${contenido}</w:r>`;
  let primero = true;
  return pXml.replace(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g, (r) => {
    if (!/<w:t[\s>]/.test(r)) return r;
    if (primero) { primero = false; return nuevo; }
    return '';
  });
}

/** Reemplaza los marcadores de un párrafo y quita la pista «   (…)» de la plantilla. */
function reemplazarParrafo(pXml, valores) {
  const texto = textoDe(pXml);
  if (!texto.includes('{{')) return pXml;
  let nuevo = texto;
  // Grupos de marcadores que van juntos (p. ej. «{{EVD-###}}, {{EVD-###}}» → «EVD-001, EVD-002»).
  for (const [grupo, valor] of Object.entries(valores.__grupos || {})) nuevo = nuevo.split(grupo).join(String(valor ?? ''));
  for (const [clave, valor] of Object.entries(valores)) {
    if (clave !== '__grupos') nuevo = nuevo.split(`{{${clave}}}`).join(String(valor ?? ''));
  }
  nuevo = nuevo.replace(/\s{3}\([^)]*\)\s*$/, '');
  return ponerTextoParrafo(pXml, nuevo);
}
const reemplazarEn = (xml, valores) => xml.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g, (p) => reemplazarParrafo(p, valores));

/** Duplica la fila con marcadores de una tabla: una fila por elemento (o una fila «sin datos»). */
function filasDesdePlantilla(tblXml, filas, vacio = 'No se registraron elementos en el periodo.') {
  const partes = elementos(tblXml, ['w:tr']);
  const idx = partes.findIndex((p) => p.tipo === 'w:tr' && textoDe(p.xml).includes('{{'));
  if (idx < 0) return tblXml;
  const plantilla = partes[idx].xml;
  const llenar = (valoresCelda) => {
    const celdas = elementos(plantilla, ['w:tc']);
    let c = 0;
    return celdas.map((e) => {
      if (e.tipo !== 'w:tc') return e.xml;
      const valor = valoresCelda[c++] ?? '';
      let hecho = false;
      // Solo el primer párrafo de la celda lleva el texto; los demás se vacían.
      return e.xml.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g, (p) => {
        if (hecho) return ponerTextoParrafo(p, '');
        hecho = true;
        return ponerTextoParrafo(p, valor);
      });
    }).join('');
  };
  const nuevas = filas.length ? filas.map(llenar) : [llenar(['—', vacio])];
  partes[idx] = { tipo: 'w:tr', xml: nuevas.join('') };
  return unir(partes);
}

async function llenarWord(inf) {
  const zip = await JSZip.loadAsync(fs.readFileSync(PLANTILLA_WORD));
  const r = inf.redaccion;
  const fechaEmision = fechaCo(inf.emision);
  const valores = {
    codigo_auditoria: inf.codigo,
    titulo_auditoria: inf.titulo,
    objeto_auditado: inf.objeto,
    tipo_auditoria: inf.tipo,
    periodo_auditado: inf.periodo,
    fecha_emision: fechaEmision,
    version_informe: inf.version,
    auditor_lider: inf.auditor,
    equipo_auditor: inf.equipo,
    area_auditada: inf.area,
    responsable_auditado: inf.responsable_area,
    clasificacion: inf.clasificacion,
    conclusion_general: r.conclusion_general,
    opinion_auditoria: inf.opinion,
    justificacion_opinion: r.justificacion_opinion,
    n_controles: inf.resumen.n_controles,
    pct_cumplimiento: pct(inf.resumen.pct_cumplimiento),
    n_graves: inf.resumen.n_graves,
    n_moderados: inf.resumen.n_moderados,
    n_leves: inf.resumen.n_leves,
    n_acciones_abiertas: inf.resumen.n_acciones_abiertas,
    n_acciones_vencidas: inf.resumen.n_acciones_vencidas,
    objetivo_general: inf.objetivo_general,
    objetivo_especifico_1: inf.objetivos[0],
    objetivo_especifico_2: inf.objetivos[1],
    alcance_incluye: inf.alcance_incluye,
    alcance_excluye: inf.alcance_excluye,
    limitaciones: inf.limitaciones,
    descripcion_muestreo: inf.muestreo,
    herramientas_usadas: inf.herramientas,
    __grupos: inf.resumen.pct_cumplimiento === null ? { '{{pct_cumplimiento}} %': 'No aplica (sin controles aplicables)' } : {},
  };

  let doc = await zip.file('word/document.xml').async('string');
  const inicio = doc.indexOf('<w:body>') + '<w:body>'.length;
  const fin = doc.lastIndexOf('</w:body>');
  let cuerpo = elementos(doc.slice(inicio, fin), ['w:p', 'w:tbl', 'w:sectPr']);

  // 1. Fuera la guía de uso (desde su título hasta el salto de página antes de «Control de versiones»)
  //    y las notas «Instrucción para la IA».
  const iGuia = cuerpo.findIndex((e) => textoDe(e.xml).startsWith('GUÍA DE USO'));
  const iVersiones = cuerpo.findIndex((e) => textoDe(e.xml).startsWith('Control de versiones'));
  if (iGuia > 0 && iVersiones > iGuia) {
    let hasta = iVersiones - 1;
    while (hasta > iGuia && cuerpo[hasta].tipo === 'texto') hasta--;
    cuerpo = [...cuerpo.slice(0, iGuia), ...cuerpo.slice(hasta + 1)];
  }
  cuerpo = cuerpo.filter((e) => !textoDe(e.xml).startsWith('INSTRUCCIÓN PARA LA IA'));

  // 2. Tablas con filas repetibles.
  const tablaCon = (marcador) => cuerpo.findIndex((e) => e.tipo === 'w:tbl' && textoDe(e.xml).includes(marcador));
  const conFilas = (marcador, filas, vacio) => {
    const i = tablaCon(marcador);
    if (i >= 0) cuerpo[i] = { ...cuerpo[i], xml: filasDesdePlantilla(cuerpo[i].xml, filas, vacio) };
  };
  conFilas('{{descripcion_cambio}}', [[inf.version, fechaEmision, inf.auditor, `Emisión del informe ${inf.codigo}, generado por DriveGuard-AI con los datos del periodo.`]]);
  conFilas('{{rol_destinatario}}', [[inf.destinatario, 'Product Owner', 'Descarga desde DriveGuard-AI (Word y Excel)']]);
  conFilas('{{aplicacion_criterio}}', inf.criterios.map((c) => [c.id, c.criterio, c.aplicacion]));
  conFilas('{{resultado_breve}}', inf.plan.map((p) => [p.id, p.procedimiento, p.tecnica, p.resultado]));
  conFilas('{{observacion}}', inf.controles.map((c) => [c.id, c.control, c.resultado, c.evidencia, c.hallazgo || '—', c.observacion]));
  conFilas('{{descripcion_riesgo}}', inf.riesgos.map((k) => [k.id, `Si no se atiende ${k.hallazgo}, la trazabilidad de los datos de conducción se debilita.`, String(k.probabilidad), String(k.impacto), String(k.puntaje), k.nivel, k.tratamiento]),
    'No hay riesgos: no se identificaron hallazgos en el periodo.');
  conFilas('{{accion_correctiva}}', inf.acciones.map((a) => [a.id, a.accion, a.hallazgo, a.responsable, fechaCo(a.fecha_compromiso), `${a.prioridad} · ${a.estado}`]),
    'No se requieren acciones: no se identificaron hallazgos.');
  conFilas('{{descripcion_evidencia}}', inf.evidencias.map((e) => [e.id, e.descripcion, e.tipo, e.ubicacion]));

  // 3. Bloque de hallazgo (título 6.n + tabla), uno por hallazgo.
  const iTitulo = cuerpo.findIndex((e) => textoDe(e.xml).includes('{{titulo_hallazgo}}'));
  if (iTitulo >= 0) {
    const titulo = cuerpo[iTitulo];
    const tabla = cuerpo[iTitulo + 1];
    const bloques = inf.hallazgos.length
      ? inf.hallazgos.flatMap((h, i) => {
        const v = {
          'HAL-###': h.id, titulo_hallazgo: h.titulo, severidad: h.severidad, tipo_hallazgo: h.tipo, area_componente: h.area,
          condicion: h.condicion, criterio: h.criterio, causa: h.causa, efecto_riesgo: h.efecto_riesgo, recomendacion: h.recomendacion,
          responsable: h.responsable, fecha_compromiso: fechaCo(h.fecha_compromiso), estado: h.estado,
        };
        v.__grupos = { '{{EVD-###}}, {{EVD-###}}': h.evidencia, '6.n ': `6.${i + 1} ` };
        return [{ tipo: 'w:p', xml: reemplazarEn(titulo.xml, v) }, { tipo: 'w:tbl', xml: reemplazarEn(tabla.xml, v) }];
      })
      : [{ tipo: 'w:p', xml: ponerTextoParrafo(titulo.xml, 'No se identificaron hallazgos en el periodo auditado.') }];
    cuerpo.splice(iTitulo, 2, ...bloques);
  }

  // 4. Listas de conclusiones y recomendaciones (un párrafo por elemento).
  const lista = (marcador, items) => {
    const i = cuerpo.findIndex((e) => textoDe(e.xml).includes(`{{${marcador}}}`));
    if (i < 0) return;
    const base = cuerpo[i].xml;
    cuerpo.splice(i, 1, ...(items.length ? items : ['No aplica']).map((t) => ({ tipo: 'w:p', xml: ponerTextoParrafo(base, t) })));
  };
  lista('conclusion_1', r.conclusiones);
  lista('recomendacion_general_1', r.recomendaciones);

  // 5. Firmas y el resto de marcadores.
  const iFirmas = tablaCon('{{fecha_firma}}');
  if (iFirmas >= 0) {
    const nombres = [inf.auditor, inf.responsable_area, inf.product_owner];
    let n = 0;
    cuerpo[iFirmas] = {
      ...cuerpo[iFirmas],
      xml: cuerpo[iFirmas].xml.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g, (p) => {
        const t = textoDe(p);
        if (t.includes('{{nombre}}')) return ponerTextoParrafo(p, t.replace('{{nombre}}', nombres[n++] || 'No evidenciado'));
        if (t.includes('{{fecha_firma}}')) return ponerTextoParrafo(p, t.replace('{{fecha_firma}}', '____ / ____ / ________'));
        return p;
      }),
    };
  }
  doc = doc.slice(0, inicio) + reemplazarEn(unir(cuerpo), valores) + doc.slice(fin);
  zip.file('word/document.xml', doc);

  for (const nombre of Object.keys(zip.files).filter((n) => /^word\/(header|footer)\d*\.xml$/.test(n))) {
    zip.file(nombre, reemplazarEn(await zip.file(nombre).async('string'), valores));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Marcadores que quedaron sin reemplazar (debe ser una lista vacía). */
async function marcadoresPendientes(bufferWord) {
  const zip = await JSZip.loadAsync(bufferWord);
  const textos = [];
  for (const n of Object.keys(zip.files).filter((x) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(x))) {
    textos.push(textoDe(await zip.file(n).async('string')));
  }
  return [...new Set((textos.join(' ').match(/\{\{[^}]*\}\}/g) || []))];
}

module.exports = { llenarExcel, llenarWord, marcadoresPendientes, textoDe, elementos };
