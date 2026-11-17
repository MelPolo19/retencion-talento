"""Pruebas del MLP en PyTorch (se omiten si PyTorch no está instalado)."""
import numpy as np
import pytest

pytest.importorskip("torch")

from retencion.models.mlp import TorchMLPClassifier  # noqa: E402


def _datos(n=300, seed=0):
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, 6))
    y = (X[:, 0] + 0.5 * X[:, 1] > 0).astype(int)  # separable por una combinación lineal
    return X, y


def test_aprende_una_relacion_simple():
    X, y = _datos()
    m = TorchMLPClassifier(hidden=(16,), epochs=80, seed=1).fit(X, y)
    acc = (m.predict(X) == y).mean()
    assert acc > 0.9


def test_interfaz_proba():
    X, y = _datos()
    m = TorchMLPClassifier(hidden=(8,), epochs=3).fit(X, y)
    p = m.predict_proba(X)
    assert p.shape == (len(X), 2)
    assert np.allclose(p.sum(axis=1), 1.0)
    assert ((p >= 0) & (p <= 1)).all()
    assert list(m.classes_) == [0, 1]


def test_reproducible_con_la_misma_semilla():
    X, y = _datos()
    a = TorchMLPClassifier(hidden=(8,), epochs=5, seed=7).fit(X, y).predict_proba(X)
    b = TorchMLPClassifier(hidden=(8,), epochs=5, seed=7).fit(X, y).predict_proba(X)
    np.testing.assert_allclose(a, b)
