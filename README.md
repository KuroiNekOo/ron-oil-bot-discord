# Ron Bot

Bot Discord de gestion des employés pour Ron Oil, intégré avec Google Sheets.

## Installation

```bash
npm install
```

## Configuration

Créer un fichier `.env` avec les variables suivantes :

| Variable | Description | Défaut |
|----------|-------------|--------|
| `APP_ID` | ID de l'application Discord | - |
| `DISCORD_TOKEN` | Token du bot Discord | - |
| `PREFIX` | Préfixe des commandes | `!` |
| `GOOGLE_CREDENTIALS_PATH` | Chemin vers le fichier credentials Google | - |
| `SPREADSHEET_ID` | ID du Google Sheet | - |
| `CURRENCY_SYMBOL` | Symbole monétaire | `$` |
| `PERIOD_START_HOUR` | Heure de début de période (0-23) | `18` |
| `RELOAD_INTERVAL_MINUTES` | Intervalle de rechargement des employés | `30` |
| `SECURITY_CHECK_INTERVAL_MINUTES` | Intervalle de vérification de sécurité | `5` |
| `SECURITY_MAX_DAYS_OLD` | Ignorer les pointages de plus de X jours | `7` |
| `SERVICE_TIMEOUT_MINUTES` | Délai d'inactivité pour statut de service | `60` |

## Lancement

```bash
npm start
```

Mode développement (auto-reload) :
```bash
npm run dev
```

---

## Commandes

### Module Stats

| Commande | Description |
|----------|-------------|
| `!stats all` | Affiche les statistiques de tous les employés |
| `!stats employes` | Envoie les stats en privé à chaque employé |
| `!stats @user` | Affiche les stats d'un employé spécifique |
| `!stats <discord_id>` | Affiche les stats par ID Discord |
| `!reload` | Recharge la liste des employés |

### Module Security

| Commande | Description |
|----------|-------------|
| `!security_pointage @user` | Vérifie les pointages d'un employé |
| `!security_pointage <discord_id>` | Vérifie les pointages par ID Discord |

---

## Fonctionnalités automatiques

### 1. Vérification des pointages

Détecte les incohérences entre la date de création du formulaire et la date saisie par l'employé.

**Fonctionnement :**
- Scan des feuilles "Pointage (début)" et "Pointage (fin)"
- Si la date saisie ≠ date de création → notification envoyée

**Notification avec suggestion :**
```
┌─────────────────────────────────────────┐
│ Vérification de pointage                │
├─────────────────────────────────────────┤
│ Date de création : 07/01/2026 14:30     │
│ Date/Heure saisie : 06/01/2026 18:45    │
│                                         │
│ Plaque camion : AB-123-CD               │
│ Plaque citerne : EF-456-GH              │
│                                         │
│ 💡 Suggestion de correction             │
│ 07/01/2026 18:45                        │
│ (même heure, date corrigée)             │
└─────────────────────────────────────────┘
[ 💡 Accepter la suggestion ]
[ 📝 Modifier la date ]
[ ✅ Valider ce pointage ]
```

**Boutons disponibles :**
| Bouton | Action |
|--------|--------|
| Accepter la suggestion | Applique automatiquement la correction (date création + heure saisie) |
| Modifier la date | Correction manuelle en 3 étapes (date → heure → minutes) |
| Valider ce pointage | Confirme que le pointage est correct |

---

### 2. Vérification des statuts de service

Compare l'activité de l'employé (livraisons) avec son statut "en service" dans le Dashboard.

**Données analysées :**
- Dernière livraison (feuille BDD)
- Statut en service TRUE/FALSE (Dashboard colonne AA)
- Dernière prise de service (Pointage début)
- Dernière fin de service (Pointage fin)

**Logique de détection :**

| Situation | Condition | Résultat |
|-----------|-----------|----------|
| Livraison récente, pas en service | Livraison < 1h, Statut = FALSE, Fin service > 1h | ⚠️ Anomalie |
| Pas de livraison, en service | Livraison > 1h, Statut = TRUE, Début service > 1h | ⚠️ Anomalie |
| Vient de terminer | Livraison < 1h, Statut = FALSE, Fin service < 1h | ✅ OK |
| Vient de commencer | Livraison > 1h, Statut = TRUE, Début service < 1h | ✅ OK |

**Notifications envoyées :**

*Anomalie "should_be_on" :*
> Vous avez effectué une livraison récemment mais vous n'êtes pas marqué en service.
> → Action recommandée : effectuer le pointage de début de service

*Anomalie "should_be_off" :*
> Vous êtes toujours marqué en service mais vous n'avez pas effectué de livraison depuis un moment.
> → Action recommandée : effectuer le pointage de fin de service

---

### 3. Envoi automatique des stats

- Envoi hebdomadaire chaque dimanche à 18h
- Stats envoyées en privé à chaque employé
- Inclut : gain, prime, notes de frais, rapatriements, fourrières, IBAN

---

### 4. Rechargement des employés

- Mise à jour automatique de la liste des employés depuis Google Sheets
- Intervalle configurable via `RELOAD_INTERVAL_MINUTES`

---

## Structure des données Google Sheets

| Feuille | Colonnes utilisées | Description |
|---------|-------------------|-------------|
| `Salariés` | C (nom), G (IBAN), L (Discord ID), M (salon privé) | Liste des employés |
| `Dashboard` | A (nom), C (gain), E (prime), AA (en service) | Stats + statut service |
| `Note de frais` | A (date), B (nom), C (type), E (montant) | Notes de frais |
| `Rapatriement` | A (date), B (nom), C-D (trajets) | Indemnités rapatriement |
| `Pointage (début)` | A (création), B (nom), C (date saisie), D-E (plaques) | Prises de service |
| `Pointage (fin)` | A (création), B (nom), C (date saisie), D-E (plaques), G (fourrière) | Fins de service |
| `BDD` | C (date/heure), E (nom) | Historique livraisons |

---

## Cache

Le module security utilise un fichier cache (`modules/security/cache.json`) pour :
- **verified** : Liste des pointages déjà vérifiés (évite les doublons)
- **statusAnomalies** : Anomalies de statut déjà notifiées (évite le spam)

Le cache est automatiquement nettoyé quand le statut d'un employé redevient cohérent.
