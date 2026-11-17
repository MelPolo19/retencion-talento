"""MLP en PyTorch con interfaz tipo scikit-learn (fit / predict_proba / predict)."""
from __future__ import annotations

import numpy as np
import torch
from sklearn.base import BaseEstimator, ClassifierMixin
from torch import nn


class TorchMLPClassifier(ClassifierMixin, BaseEstimator):
    """Perceptrón multicapa para clasificación binaria sobre datos tabulares.

    Arquitectura pequeña (el dataset tiene ~1,000 filas de entrenamiento): capas
    ocultas con ReLU y dropout, pérdida BCE y regularización L2 (weight_decay).
    Sin parada temprana: el número de épocas es fijo, para que el resultado no
    dependa de un conjunto de validación interno que mezclaría casos sintéticos.
    """

    def __init__(
        self,
        hidden=(64, 32),
        dropout=0.3,
        lr=1e-3,
        weight_decay=1e-4,
        epochs=60,
        batch_size=64,
        seed=42,
    ):
        self.hidden = hidden
        self.dropout = dropout
        self.lr = lr
        self.weight_decay = weight_decay
        self.epochs = epochs
        self.batch_size = batch_size
        self.seed = seed

    def fit(self, X, y):
        torch.manual_seed(self.seed)
        X = torch.as_tensor(np.asarray(X, dtype=np.float32))
        y = torch.as_tensor(np.asarray(y, dtype=np.float32)).reshape(-1, 1)
        self.classes_ = np.array([0, 1])
        self.n_features_in_ = X.shape[1]

        layers, d = [], X.shape[1]
        for h in self.hidden:
            layers += [nn.Linear(d, h), nn.ReLU(), nn.Dropout(self.dropout)]
            d = h
        layers.append(nn.Linear(d, 1))
        self.model_ = nn.Sequential(*layers)

        opt = torch.optim.Adam(
            self.model_.parameters(), lr=self.lr, weight_decay=self.weight_decay
        )
        loss_fn = nn.BCEWithLogitsLoss()
        gen = torch.Generator().manual_seed(self.seed)

        self.model_.train()
        n = X.shape[0]
        for _ in range(self.epochs):
            perm = torch.randperm(n, generator=gen)
            for i in range(0, n, self.batch_size):
                idx = perm[i : i + self.batch_size]
                opt.zero_grad()
                loss_fn(self.model_(X[idx]), y[idx]).backward()
                opt.step()
        self.model_.eval()
        return self

    def predict_proba(self, X):
        X = torch.as_tensor(np.asarray(X, dtype=np.float32))
        self.model_.eval()
        with torch.no_grad():
            p = torch.sigmoid(self.model_(X)).numpy().ravel()
        return np.column_stack([1.0 - p, p])

    def predict(self, X, threshold: float = 0.5):
        return (self.predict_proba(X)[:, 1] >= threshold).astype(int)
