"""
US-32 / US-38 — Reentrenamiento del modelo de riesgo de DriveGuard AI.

Qué hace:
  1. Reúne y limpia los datos de recorridos (uno por fila, ya agregados).
     - Con datos reales:   python entrenar_modelo.py --csv datos_recorridos.csv
       (el CSV se saca con backend/sql/07_exportar_dataset.sql)
     - Sin CSV: genera un conjunto sintético con el mismo formato que produce
       el simulador, para poder entrenar y comparar mientras se acumulan datos.
  2. Compara el modelo ACTUAL (v1 = fórmula fija: 100 - 5*excesos - 10*frenadas,
     riesgoso si nivel < 50 o incidentes >= 3) contra el modelo NUEVO
     (v2 = regresión logística con escalado, clases balanceadas).
  3. Mide precisión, recall, falsas alarmas, casos sin detectar y velocidad.
  4. Exporta el modelo v2 a JSON (ia/modelos/modelo_v2.json). El backend Node lo
     usa sin Python (backend/src/iaRiesgo.js) y se puede volver a v1 con
     IA_PROVEEDOR=formula.

Requisitos: numpy, pandas, scikit-learn.
"""

import argparse
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix, f1_score, precision_score, recall_score
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

AQUI = Path(__file__).resolve().parent

# Mismo orden que usa backend/src/iaRiesgo.js (extraerCaracteristicas)
CARACTERISTICAS = [
    "pct_excesos",        # % de lecturas con velocidad > 80 km/h
    "pct_frenadas",       # % de lecturas con aceleración < -4 m/s²
    "velocidad_media",    # km/h
    "velocidad_max",      # km/h
    "aceleracion_min",    # m/s² (la frenada más fuerte)
    "incidentes",         # incidentes del recorrido
    "incidentes_altos",   # incidentes con nivel_riesgo = alto
]


# ---------------------------------------------------------------------------
# 1. Datos
# ---------------------------------------------------------------------------
def generar_sinteticos(n=4000, semilla=7):
    """Recorridos simulados. La etiqueta "riesgoso" sale de una conducta latente
    (no de la fórmula), con ruido, para que la comparación sea justa."""
    rng = np.random.default_rng(semilla)
    conducta = rng.beta(2, 5, n)  # 0 = muy prudente, 1 = muy riesgoso
    lecturas = rng.integers(20, 400, n)
    vel_media = 45 + 45 * conducta + rng.normal(0, 8, n)
    vel_max = vel_media + 15 + 35 * conducta + rng.normal(0, 6, n)
    p_exceso = np.clip(0.02 + 0.35 * conducta ** 1.5 + rng.normal(0, 0.03, n), 0, 1)
    p_frenada = np.clip(0.005 + 0.12 * conducta ** 2 + rng.normal(0, 0.01, n), 0, 1)
    excesos = rng.binomial(lecturas, p_exceso)
    frenadas = rng.binomial(lecturas, p_frenada)
    acel_min = -1.5 - 6 * conducta + rng.normal(0, 0.8, n)
    incidentes = rng.poisson(0.2 + 4 * conducta ** 2)
    incidentes_altos = rng.binomial(incidentes, np.clip(0.1 + 0.6 * conducta, 0, 1))
    # Verdad de terreno: conducta latente alta, con 8% de etiquetas ruidosas.
    riesgoso = (conducta + rng.normal(0, 0.06, n)) > 0.42

    return pd.DataFrame({
        "recorrido_id": [f"sim-{i}" for i in range(n)],
        "total_lecturas": lecturas,
        "excesos_velocidad": excesos,
        "frenadas_bruscas": frenadas,
        "velocidad_media": vel_media.round(1),
        "velocidad_max": vel_max.round(1),
        "aceleracion_min": acel_min.round(2),
        "incidentes": incidentes,
        "incidentes_altos": incidentes_altos,
        "riesgoso": riesgoso.astype(int),
    })


def cargar_csv(ruta):
    df = pd.read_csv(ruta)
    if "riesgoso" not in df.columns:
        # Etiqueta para datos reales: el recorrido tuvo un incidente alto o
        # el supervisor lo marcó (columna opcional "marcado_riesgoso").
        marcado = df["marcado_riesgoso"].fillna(0) if "marcado_riesgoso" in df.columns else 0
        df["riesgoso"] = ((df["incidentes_altos"] > 0) | (marcado == 1)).astype(int)
    return df


def limpiar(df):
    antes = len(df)
    df = df.dropna(subset=["total_lecturas"]).copy()
    df = df[df["total_lecturas"] > 0]
    for col in ["velocidad_media", "velocidad_max"]:
        df[col] = df[col].fillna(0).clip(0, 250)  # valores imposibles de un sensor
    df["aceleracion_min"] = df["aceleracion_min"].fillna(0).clip(-15, 5)
    df[["incidentes", "incidentes_altos"]] = df[["incidentes", "incidentes_altos"]].fillna(0)
    df["pct_excesos"] = 100 * df["excesos_velocidad"] / df["total_lecturas"]
    df["pct_frenadas"] = 100 * df["frenadas_bruscas"] / df["total_lecturas"]
    df = df.drop_duplicates(subset=["recorrido_id"])
    return df, antes - len(df)


# ---------------------------------------------------------------------------
# 2. Modelos
# ---------------------------------------------------------------------------
def predecir_formula(df):
    """Modelo actual (v1): fórmula fija del backend (nivelSeguridad.js)."""
    nivel = (100 - 5 * df["excesos_velocidad"] - 10 * df["frenadas_bruscas"]).clip(lower=0)
    return ((nivel < 50) | (df["incidentes"] >= 3)).astype(int).to_numpy()


def metricas(y_real, y_pred, segundos, n):
    tn, fp, fn, tp = confusion_matrix(y_real, y_pred, labels=[0, 1]).ravel()
    return {
        "precision": round(float(precision_score(y_real, y_pred, zero_division=0)), 3),
        "recall": round(float(recall_score(y_real, y_pred, zero_division=0)), 3),
        "f1": round(float(f1_score(y_real, y_pred, zero_division=0)), 3),
        "falsas_alarmas": int(fp),
        "sin_detectar": int(fn),
        "aciertos": int(tp + tn),
        "total": int(n),
        "microsegundos_por_recorrido": round(1e6 * segundos / max(n, 1), 2),
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--csv", help="CSV exportado con backend/sql/07_exportar_dataset.sql")
    p.add_argument("--salida", default=str(AQUI / "modelos" / "modelo_v2.json"))
    args = p.parse_args()

    origen = f"CSV real ({args.csv})" if args.csv else "sintético (simulador)"
    df = cargar_csv(args.csv) if args.csv else generar_sinteticos()
    df, descartados = limpiar(df)
    print(f"Datos: {len(df)} recorridos ({origen}), {descartados} descartados en la limpieza")
    print(f"Riesgosos: {df['riesgoso'].mean():.1%}")

    X = df[CARACTERISTICAS].to_numpy(dtype=float)
    y = df["riesgoso"].to_numpy()
    X_ent, X_prueba, y_ent, y_prueba, _, df_prueba = train_test_split(
        X, y, df, test_size=0.25, random_state=42, stratify=y
    )

    # v1: fórmula
    t = time.perf_counter()
    pred_v1 = predecir_formula(df_prueba)
    m_v1 = metricas(y_prueba, pred_v1, time.perf_counter() - t, len(y_prueba))

    # v2: regresión logística (exportable a JSON)
    escalador = StandardScaler().fit(X_ent)
    modelo = LogisticRegression(class_weight="balanced", max_iter=1000).fit(escalador.transform(X_ent), y_ent)
    t = time.perf_counter()
    pred_v2 = modelo.predict(escalador.transform(X_prueba))
    m_v2 = metricas(y_prueba, pred_v2, time.perf_counter() - t, len(y_prueba))

    # Referencia: bosque aleatorio (no se publica, solo para comparar)
    bosque = RandomForestClassifier(n_estimators=200, random_state=42, class_weight="balanced").fit(X_ent, y_ent)
    t = time.perf_counter()
    pred_rf = bosque.predict(X_prueba)
    m_rf = metricas(y_prueba, pred_rf, time.perf_counter() - t, len(y_prueba))

    for nombre, m in [("v1 fórmula", m_v1), ("v2 regresión logística", m_v2), ("bosque aleatorio (ref.)", m_rf)]:
        print(f"{nombre:28s} {m}")

    salida = Path(args.salida)
    salida.parent.mkdir(parents=True, exist_ok=True)
    exportado = {
        "version": "v2",
        "tipo": "regresion_logistica",
        "entrenado": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "origen_datos": origen,
        "caracteristicas": CARACTERISTICAS,
        "media": escalador.mean_.round(6).tolist(),
        "escala": escalador.scale_.round(6).tolist(),
        "coeficientes": modelo.coef_[0].round(6).tolist(),
        "intercepto": round(float(modelo.intercept_[0]), 6),
        "umbral": 0.5,
        "metricas": {"v1_formula": m_v1, "v2": m_v2, "referencia_bosque": m_rf},
    }
    texto = json.dumps(exportado, indent=2, ensure_ascii=False)
    salida.write_text(texto, encoding="utf-8")
    # Copia que usa el backend en Render (allí solo se despliega la carpeta backend/).
    copia_backend = AQUI.parent / "backend" / "src" / "modelos" / "modelo_v2.json"
    copia_backend.parent.mkdir(parents=True, exist_ok=True)
    copia_backend.write_text(texto, encoding="utf-8")
    print(f"Modelo exportado en {salida} y en {copia_backend}")

    filas = "\n".join(
        f"| {n} | {m['precision']} | {m['recall']} | {m['f1']} | {m['falsas_alarmas']} | {m['sin_detectar']} | {m['microsegundos_por_recorrido']} |"
        for n, m in [("v1 – fórmula fija (actual)", m_v1), ("v2 – regresión logística (nuevo)", m_v2), ("Bosque aleatorio (solo referencia)", m_rf)]
    )
    informe = f"""# US-32 — Comparación del modelo actual contra el nuevo

- Fecha: {exportado['entrenado']}
- Datos: {len(df)} recorridos, origen **{origen}**; {descartados} descartados en la limpieza.
- Prueba: 25 % de los recorridos ({len(y_prueba)}), separados antes de entrenar.

| Modelo | Precisión | Recall | F1 | Falsas alarmas | Sin detectar | µs por recorrido |
|---|---|---|---|---|---|---|
{filas}

**Falsas alarmas**: recorridos normales marcados como riesgosos. **Sin detectar**: riesgosos que el modelo no vio.

## Decisión

Se publica v2 (`ia/modelos/modelo_v2.json`), que usa el backend como respaldo local de Gemini (US-38).
Para volver al modelo anterior sin desplegar código: en Render, `IA_PROVEEDOR=formula`.

Volver a correr con datos reales: `python ia/entrenar_modelo.py --csv datos_recorridos.csv`
(el CSV sale de `backend/sql/07_exportar_dataset.sql`).
"""
    (AQUI / "resultados").mkdir(exist_ok=True)
    (AQUI / "resultados" / "US-32-comparacion-modelos.md").write_text(informe, encoding="utf-8")


if __name__ == "__main__":
    main()
