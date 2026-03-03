const { google } = require('googleapis');
const path = require('path');
const fs = require('fs');

const STATS_FILE_PATH = path.resolve(__dirname, '../../stats.json');

class SheetsService {
    constructor() {
        this.sheets = null;
        this.spreadsheetId = process.env.SPREADSHEET_ID;
        this.employeesDirectory = []; // Cache des employés avec leurs IDs Discord
        this.isInitialized = false;
    }

    async init() {
        if (this.isInitialized) return;

        const auth = new google.auth.GoogleAuth({
            keyFile: path.resolve(process.env.GOOGLE_CREDENTIALS_PATH),
            scopes: ['https://www.googleapis.com/auth/spreadsheets'], // Lecture/écriture pour le module security
        });
        this.sheets = google.sheets({ version: 'v4', auth });

        // Précharger la liste des employés avec leurs IDs Discord
        await this.loadEmployeesDirectory();
        this.isInitialized = true;
    }

    // Charger la liste des employés depuis la feuille "Salariés"
    async loadEmployeesDirectory() {
        // Récupérer la colonne de fin de contrat depuis .env (par défaut N)
        const contractEndColumn = process.env.CONTRACT_END_COLUMN || 'N';
        const ranges = [`'Salariés'!C2:${contractEndColumn}21`, `'Salariés'!C28:${contractEndColumn}47`];
        this.employeesDirectory = [];

        for (const range of ranges) {
            const response = await this.sheets.spreadsheets.values.get({
                spreadsheetId: this.spreadsheetId,
                range: range,
            });

            const rows = response.data.values || [];
            for (const row of rows) {
                const name = row[0]?.trim(); // Colonne C = index 0
                const iban = row[4]?.trim(); // Colonne G = index 4 (G - C = 4)
                const discordId = row[9]?.trim(); // Colonne L = index 9 (L - C = 9)
                const privateChannelId = row[10]?.trim(); // Colonne M = index 10 (M - C = 10)
                const contractEndDate = row[11]?.trim(); // Colonne N = index 11 (N - C = 11)

                if (name) {
                    const parsedContractEndDate = this.parseDate(contractEndDate);
                    // Log pour déboguer le parsing des dates
                    if (contractEndDate) {
                        console.log(`[Sheets] ${name}: date brute = "${contractEndDate}", parsée = ${parsedContractEndDate}`);
                    }
                    this.employeesDirectory.push({
                        name: name,
                        nameLower: name.toLowerCase(),
                        iban: iban || null,
                        discordId: discordId || null,
                        privateChannelId: privateChannelId || null,
                        contractEndDate: parsedContractEndDate,
                    });
                }
            }
        }

        console.log(`Employés chargés: ${this.employeesDirectory.length}`);
    }

    // Trouver un employé par son ID Discord
    getEmployeeByDiscordId(discordId) {
        return this.employeesDirectory.find(emp => emp.discordId === discordId);
    }

    // Trouver un employé par son nom
    getEmployeeByName(name) {
        const nameLower = name.toLowerCase();
        return this.employeesDirectory.find(emp => emp.nameLower === nameLower);
    }

    // Obtenir tous les employés du répertoire
    getEmployeesDirectory() {
        return this.employeesDirectory;
    }

    // Recharger la liste des employés (pour mise à jour manuelle ou périodique)
    async reloadEmployeesDirectory() {
        if (!this.sheets) {
            await this.init();
        } else {
            await this.loadEmployeesDirectory();
        }
        return this.employeesDirectory.length;
    }

    // Obtenir la période (dernière semaine complète : dimanche Xh -> dimanche Xh)
    getPeriod() {
        const now = new Date();
        const currentDay = now.getDay(); // 0 = dimanche
        const periodStartHour = parseInt(process.env.PERIOD_START_HOUR) || 18;

        // Trouver le dernier dimanche à l'heure configurée (fin de période)
        const endDate = new Date(now);

        if (currentDay === 0) {
            // On est dimanche
            if (now.getHours() >= periodStartHour) {
                // Dimanche après l'heure configurée -> fin = aujourd'hui à cette heure
                endDate.setHours(periodStartHour, 0, 0, 0);
            } else {
                // Dimanche avant l'heure configurée -> fin = dimanche dernier
                endDate.setDate(now.getDate() - 7);
                endDate.setHours(periodStartHour, 0, 0, 0);
            }
        } else {
            // Autre jour -> trouver le dimanche précédent
            const daysSinceSunday = currentDay;
            endDate.setDate(now.getDate() - daysSinceSunday);
            endDate.setHours(periodStartHour, 0, 0, 0);
        }

        // Début = 7 jours avant la fin
        const startDate = new Date(endDate);
        startDate.setDate(endDate.getDate() - 7);

        return { startDate, endDate };
    }

    // Récupérer les gains/primes depuis Dashboard (indexé par nom)
    async getDashboardData() {
        const ranges = ["'Dashboard'!A4:E23", "'Dashboard'!A30:E49"];
        const dashboardData = {};

        for (const range of ranges) {
            const response = await this.sheets.spreadsheets.values.get({
                spreadsheetId: this.spreadsheetId,
                range: range,
            });

            const rows = response.data.values || [];
            for (const row of rows) {
                const name = row[0]?.trim();
                if (name) {
                    dashboardData[name.toLowerCase()] = {
                        livraisons: parseInt(row[1]) || 0,     // Colonne B
                        gainEmploye: this.parseNumber(row[2]), // Colonne C
                        prime: this.parseNumber(row[4]),       // Colonne E
                    };
                }
            }
        }

        return dashboardData;
    }

    // Récupérer les notes de frais
    async getNotesDeFrais() {
        const response = await this.sheets.spreadsheets.values.get({
            spreadsheetId: this.spreadsheetId,
            range: "'Note de frais'!A:E",
        });

        const rows = response.data.values || [];
        const notes = [];

        // Skip header row
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row[0] && row[1]) {
                notes.push({
                    date: this.parseDate(row[0]),
                    employeeName: row[1]?.trim().toLowerCase(),
                    type: row[2]?.trim() || '',
                    montant: this.parseNumber(row[4]), // Colonne E
                });
            }
        }

        return notes;
    }

    // Récupérer les fourrières depuis Pannes
    async getFourrieres() {
        const response = await this.sheets.spreadsheets.values.get({
            spreadsheetId: this.spreadsheetId,
            range: "'Pannes'!A:D",
        });

        const rows = response.data.values || [];
        const fourrieres = [];

        // Skip header row
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row[0] && row[1]) {
                const plaqueCamion = row[2]?.trim();   // Colonne C
                const plaqueCiterne = row[3]?.trim(); // Colonne D

                // +280 si plaque camion, +280 si plaque citerne
                let montant = 0;
                if (plaqueCamion) montant += 280;
                if (plaqueCiterne) montant += 280;

                if (montant > 0) {
                    fourrieres.push({
                        date: this.parseDate(row[0]),      // Colonne A (horodatage)
                        employeeName: row[1]?.trim().toLowerCase(), // Colonne B
                        montant: montant,
                    });
                }
            }
        }

        return fourrieres;
    }

    // Récupérer les rapatriements
    async getRapatriements() {
        const response = await this.sheets.spreadsheets.values.get({
            spreadsheetId: this.spreadsheetId,
            range: "'Rapatriement'!A:D",
        });

        const rows = response.data.values || [];
        const rapatriements = [];

        // Skip header row
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row[0] && row[1]) {
                const colC = row[2]?.trim(); // Colonne C
                const colD = row[3]?.trim(); // Colonne D

                // +400 si colonne C non vide, +400 si colonne D non vide
                let montant = 0;
                if (colC) montant += 400;
                if (colD) montant += 400;

                if (montant > 0) {
                    rapatriements.push({
                        date: this.parseDate(row[0]),      // Colonne A
                        employeeName: row[1]?.trim().toLowerCase(), // Colonne B
                        montant: montant,
                    });
                }
            }
        }

        return rapatriements;
    }

    // Calculer le remboursement des notes de frais
    calculateRemboursement(type, montant) {
        const autrePercent = parseInt(process.env.AUTRE_REMBOURSEMENT_PERCENT) || 50;

        if (type.includes('50%')) {
            return montant * 0.5;
        } else if (type.includes('100%')) {
            return montant;
        } else if (type.toLowerCase().includes('autre')) {
            return montant * (autrePercent / 100);
        }
        return 0;
    }

    // Parser un nombre depuis une chaîne
    parseNumber(value) {
        if (!value) return 0;
        // Enlever les espaces, €, et remplacer , par .
        const cleaned = value.toString().replace(/[€\s]/g, '').replace(',', '.');
        const num = parseFloat(cleaned);
        return isNaN(num) ? 0 : num;
    }

    // Parser une date
    parseDate(value) {
        if (!value) return null;

        // Format attendu: DD/MM/YYYY HH:MM ou DD/MM/YYYY
        const parts = value.split(' ');
        const dateParts = parts[0].split('/');

        if (dateParts.length === 3) {
            const day = parseInt(dateParts[0]);
            const month = parseInt(dateParts[1]) - 1;
            const year = parseInt(dateParts[2]);

            let hours = 0, minutes = 0;
            if (parts[1]) {
                const timeParts = parts[1].split(':');
                hours = parseInt(timeParts[0]) || 0;
                minutes = parseInt(timeParts[1]) || 0;
            }

            return new Date(year, month, day, hours, minutes);
        }

        return null;
    }

    // Vérifier si une date est dans la période (début inclus, fin exclue)
    isInPeriod(date, startDate, endDate) {
        if (!date) return false;
        return date >= startDate && date < endDate;
    }

    // Calculer les stats pour un employé spécifique (par nom)
    calculateStatsForEmployee(employeeName, dashboardData, notesDeFrais, fourrieres, rapatriements, startDate, endDate, podiumWinners = {}, palierData = { level: 0, amount: 0 }) {
        const nameLower = employeeName.toLowerCase();

        // Récupérer les données du Dashboard (peut être vide)
        const dashboard = dashboardData[nameLower] || { livraisons: 0, gainEmploye: 0, prime: 0 };

        // Calculer total notes de frais
        let totalNotesDeFrais = 0;
        for (const note of notesDeFrais) {
            if (note.employeeName === nameLower &&
                this.isInPeriod(note.date, startDate, endDate)) {
                totalNotesDeFrais += this.calculateRemboursement(note.type, note.montant);
            }
        }

        // Calculer total fourrières
        let totalFourrieres = 0;
        for (const fourriere of fourrieres) {
            if (fourriere.employeeName === nameLower &&
                this.isInPeriod(fourriere.date, startDate, endDate)) {
                totalFourrieres += fourriere.montant;
            }
        }

        // Calculer total rapatriements
        let totalRapatriements = 0;
        for (const rapatriement of rapatriements) {
            if (rapatriement.employeeName === nameLower &&
                this.isInPeriod(rapatriement.date, startDate, endDate)) {
                totalRapatriements += rapatriement.montant;
            }
        }

        // Calculer les primes spéciales (podium + palier)
        let primePodium = 0;
        let primePalier = 0;
        let podiumPlace = null;

        const podiumInfo = podiumWinners[nameLower];
        if (podiumInfo) {
            podiumPlace = podiumInfo.place;
            primePodium = podiumInfo.primeFixe;
            primePalier = palierData.amount * (podiumInfo.palierPercent / 100);
        }

        // Calculer prime finale : (prime + notes de frais + rapatriements + primePodium + primePalier) - fourrières
        const primeFinale = (dashboard.prime + totalNotesDeFrais + totalRapatriements + primePodium + primePalier) - totalFourrieres;

        return {
            name: employeeName,
            livraisons: dashboard.livraisons,
            gainEmploye: dashboard.gainEmploye,
            prime: dashboard.prime,
            totalNotesDeFrais: totalNotesDeFrais,
            totalRapatriements: totalRapatriements,
            totalFourrieres: totalFourrieres,
            // Primes spéciales
            podiumPlace: podiumPlace,
            primePodium: primePodium,
            primePalier: primePalier,
            palierLevel: palierData.level,
            // Total
            primeFinale: primeFinale,
        };
    }

    // Calculer les stats pour un employé par son ID Discord
    async calculateStatsByDiscordId(discordId) {
        await this.init();

        const employeeInfo = this.getEmployeeByDiscordId(discordId);
        if (!employeeInfo) {
            return { error: 'employee_not_found' };
        }

        const { startDate, endDate } = this.getPeriod();
        const dashboardData = await this.getDashboardData();
        const notesDeFrais = await this.getNotesDeFrais();
        const fourrieres = await this.getFourrieres();
        const rapatriements = await this.getRapatriements();
        const podiumWinners = await this.getPodiumWinners();
        const palierData = await this.getPalierData();

        const stat = this.calculateStatsForEmployee(
            employeeInfo.name,
            dashboardData,
            notesDeFrais,
            fourrieres,
            rapatriements,
            startDate,
            endDate,
            podiumWinners,
            palierData
        );

        return {
            period: { startDate, endDate },
            stat: stat,
            palierData: palierData,
        };
    }

    // Calculer toutes les stats pour tous les employés (basé sur Salariés)
    async calculateAllStats() {
        await this.init();

        const { startDate, endDate } = this.getPeriod();
        const dashboardData = await this.getDashboardData();
        const notesDeFrais = await this.getNotesDeFrais();
        const fourrieres = await this.getFourrieres();
        const rapatriements = await this.getRapatriements();
        const podiumWinners = await this.getPodiumWinners();
        const palierData = await this.getPalierData();

        const stats = [];

        // Parcourir tous les employés de Salariés (et non Dashboard)
        for (const employee of this.employeesDirectory) {
            const stat = this.calculateStatsForEmployee(
                employee.name,
                dashboardData,
                notesDeFrais,
                fourrieres,
                rapatriements,
                startDate,
                endDate,
                podiumWinners,
                palierData
            );

            stats.push(stat);
        }

        // Retourner tous les employés (même ceux à 0)
        return {
            period: { startDate, endDate },
            stats: stats,
            palierData: palierData,
        };
    }

    // Récupérer le montant du palier atteint (dernier palier coché)
    // Cases: P20 à P25, Montants: S20 à S25
    async getPalierData() {
        await this.init();

        const sheetName = process.env.COMPTABILITE_SHEET || 'Comptabilité';

        // Récupérer les cases (P20:P25) et les montants (S20:S25)
        const response = await this.sheets.spreadsheets.values.get({
            spreadsheetId: this.spreadsheetId,
            range: `'${sheetName}'!P20:S26`,
        });

        const rows = response.data.values || [];
        let lastCheckedAmount = 0;
        let lastCheckedLevel = 0;

        // Parcourir les 6 niveaux de palier
        for (let i = 0; i < rows.length && i < 7; i++) {
            const row = rows[i];
            const isChecked = row[0]?.toString().toUpperCase();
            const amount = this.parseNumber(row[3]); // S = index 3 (S - P = 3)

            // Vérifier si la case est cochée (TRUE ou VRAI)
            if (isChecked === 'TRUE' || isChecked === 'VRAI') {
                lastCheckedAmount = amount;
                lastCheckedLevel = i + 1;
            }
        }

        return {
            level: lastCheckedLevel,
            amount: lastCheckedAmount,
        };
    }

    // Récupérer les gagnants du podium depuis les cellules configurées
    async getPodiumWinners() {
        await this.init();

        const sheetName = process.env.COMPTABILITE_SHEET || 'Comptabilité';
        const winners = {};

        // Configuration des 3 places du podium
        const podiumConfig = [
            { place: 1, cell: process.env.PODIUM_1_CELL, amount: parseFloat(process.env.PODIUM_1_AMOUNT) || 0, palierPercent: parseFloat(process.env.PODIUM_1_PALIER_PERCENT) || 0 },
            { place: 2, cell: process.env.PODIUM_2_CELL, amount: parseFloat(process.env.PODIUM_2_AMOUNT) || 0, palierPercent: parseFloat(process.env.PODIUM_2_PALIER_PERCENT) || 0 },
            { place: 3, cell: process.env.PODIUM_3_CELL, amount: parseFloat(process.env.PODIUM_3_AMOUNT) || 0, palierPercent: parseFloat(process.env.PODIUM_3_PALIER_PERCENT) || 0 },
        ];

        // Récupérer les noms des gagnants depuis les cellules
        for (const config of podiumConfig) {
            if (!config.cell) continue;

            try {
                const response = await this.sheets.spreadsheets.values.get({
                    spreadsheetId: this.spreadsheetId,
                    range: `'${sheetName}'!${config.cell}`,
                    valueRenderOption: 'FORMATTED_VALUE',
                });

                const winnerName = response.data.values?.[0]?.[0]?.trim();
                if (winnerName) {
                    winners[winnerName.toLowerCase()] = {
                        place: config.place,
                        name: winnerName,
                        primeFixe: config.amount,
                        palierPercent: config.palierPercent,
                    };
                }
            } catch (error) {
                console.error(`Erreur lecture cellule podium ${config.cell}:`, error.message);
            }
        }

        return winners;
    }

    // Générer une clé unique pour une période (format: "YYYY-MM-DD_YYYY-MM-DD")
    generatePeriodKey(startDate, endDate) {
        const formatDate = (date) => {
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            return `${year}-${month}-${day}`;
        };
        return `${formatDate(startDate)}_${formatDate(endDate)}`;
    }

    // Charger toutes les stats sauvegardées
    loadAllSavedStats() {
        try {
            if (fs.existsSync(STATS_FILE_PATH)) {
                const data = fs.readFileSync(STATS_FILE_PATH, 'utf8');
                return JSON.parse(data);
            }
        } catch (error) {
            console.error('Erreur chargement stats.json:', error.message);
        }
        return {};
    }

    // Sauvegarder les stats pour une période
    saveStatsForPeriod(period, stats, palierData) {
        const allStats = this.loadAllSavedStats();
        const periodKey = this.generatePeriodKey(period.startDate, period.endDate);

        allStats[periodKey] = {
            period: {
                startDate: period.startDate.toISOString(),
                endDate: period.endDate.toISOString(),
            },
            stats: stats,
            palierData: palierData,
            savedAt: new Date().toISOString(),
        };

        try {
            fs.writeFileSync(STATS_FILE_PATH, JSON.stringify(allStats, null, 2), 'utf8');
            console.log(`Stats sauvegardées pour la période ${periodKey}`);
            return true;
        } catch (error) {
            console.error('Erreur sauvegarde stats.json:', error.message);
            return false;
        }
    }

    // Récupérer les stats sauvegardées pour la période actuelle
    getSavedStatsForCurrentPeriod() {
        const { startDate, endDate } = this.getPeriod();
        const periodKey = this.generatePeriodKey(startDate, endDate);
        const allStats = this.loadAllSavedStats();

        if (allStats[periodKey]) {
            const saved = allStats[periodKey];
            return {
                period: {
                    startDate: new Date(saved.period.startDate),
                    endDate: new Date(saved.period.endDate),
                },
                stats: saved.stats,
                palierData: saved.palierData,
                fromCache: true,
            };
        }

        return null;
    }

    // Supprimer une ligne d'une feuille (pour le module security)
    async deleteRow(sheetName, rowIndex) {
        await this.init();

        // Récupérer l'ID de la feuille
        const spreadsheet = await this.sheets.spreadsheets.get({
            spreadsheetId: this.spreadsheetId,
        });

        const sheet = spreadsheet.data.sheets.find(
            s => s.properties.title === sheetName
        );

        if (!sheet) {
            throw new Error(`Feuille "${sheetName}" non trouvée`);
        }

        const sheetId = sheet.properties.sheetId;

        // Supprimer la ligne
        await this.sheets.spreadsheets.batchUpdate({
            spreadsheetId: this.spreadsheetId,
            requestBody: {
                requests: [{
                    deleteDimension: {
                        range: {
                            sheetId: sheetId,
                            dimension: 'ROWS',
                            startIndex: rowIndex - 1, // L'API utilise des index 0-based
                            endIndex: rowIndex,
                        }
                    }
                }]
            }
        });
    }

    // Modifier une cellule spécifique
    async updateCell(sheetName, rowIndex, column, value) {
        await this.init();

        const range = `'${sheetName}'!${column}${rowIndex}`;

        await this.sheets.spreadsheets.values.update({
            spreadsheetId: this.spreadsheetId,
            range: range,
            valueInputOption: 'USER_ENTERED',
            requestBody: {
                values: [[value]]
            }
        });
    }

    // Récupérer le numéro de semaine actuel depuis Dashboard M4
    async getWeekNumber() {
        await this.init();

        const response = await this.sheets.spreadsheets.values.get({
            spreadsheetId: this.spreadsheetId,
            range: "'Dashboard'!M4",
        });

        const value = response.data.values?.[0]?.[0];
        return parseInt(value) || 0;
    }

    // Mettre à jour le numéro de semaine dans Dashboard M4
    async updateWeekNumber(newWeekNumber) {
        await this.init();

        await this.sheets.spreadsheets.values.update({
            spreadsheetId: this.spreadsheetId,
            range: "'Dashboard'!M4",
            valueInputOption: 'RAW',
            requestBody: {
                values: [[newWeekNumber]]
            }
        });

        console.log(`Numéro de semaine mis à jour: ${newWeekNumber}`);
        return newWeekNumber;
    }

    // Incrémenter le numéro de semaine (passer à la semaine suivante)
    async incrementWeekNumber() {
        const currentWeek = await this.getWeekNumber();
        // Semaine 52 -> 1, sinon +1
        const newWeek = currentWeek >= 52 ? 1 : currentWeek + 1;
        return await this.updateWeekNumber(newWeek);
    }

    // Récupérer les statuts de service depuis Dashboard (colonne AA = en service VRAI/FAUX)
    async getServiceStatuses() {
        await this.init();

        const ranges = ["'Dashboard'!A4:AA23", "'Dashboard'!A30:AA49"];
        const statuses = {};

        for (const range of ranges) {
            const response = await this.sheets.spreadsheets.values.get({
                spreadsheetId: this.spreadsheetId,
                range: range,
            });

            const rows = response.data.values || [];
            for (const row of rows) {
                const name = row[0]?.trim(); // Colonne A = nom
                if (name) {
                    // Colonne AA = index 26 (AA - A = 26)
                    const statusValue = row[26]?.trim()?.toUpperCase();
                    // Accepter VRAI (français) et TRUE (anglais)
                    statuses[name.toLowerCase()] = statusValue === 'VRAI' || statusValue === 'TRUE';
                }
            }
        }

        return statuses;
    }

    // Récupérer les dernières livraisons depuis BDD (colonne C = date/heure, colonne E = nom)
    async getLastDeliveries() {
        await this.init();

        const response = await this.sheets.spreadsheets.values.get({
            spreadsheetId: this.spreadsheetId,
            range: "'BDD'!C3:E",
        });

        const rows = response.data.values || [];
        const deliveries = {};

        for (const row of rows) {
            const dateTime = row[0]?.trim(); // Colonne C = index 0
            const employeeName = row[2]?.trim(); // Colonne E = index 2 (E - C = 2)

            if (dateTime && employeeName) {
                const parsedDate = this.parseDate(dateTime);
                if (parsedDate) {
                    const nameLower = employeeName.toLowerCase();
                    // Garder uniquement la dernière livraison (la plus récente)
                    if (!deliveries[nameLower] || parsedDate > deliveries[nameLower]) {
                        deliveries[nameLower] = parsedDate;
                    }
                }
            }
        }

        return deliveries;
    }

    // Récupérer toutes les livraisons d'un employé (triées par date décroissante)
    async getAllDeliveriesForEmployee(employeeName) {
        await this.init();

        const response = await this.sheets.spreadsheets.values.get({
            spreadsheetId: this.spreadsheetId,
            range: "'BDD'!C3:E",
        });

        const rows = response.data.values || [];
        const deliveries = [];
        const nameLower = employeeName.toLowerCase();

        for (const row of rows) {
            const dateTime = row[0]?.trim(); // Colonne C = index 0
            const rowEmployeeName = row[2]?.trim(); // Colonne E = index 2

            if (dateTime && rowEmployeeName && rowEmployeeName.toLowerCase() === nameLower) {
                const parsedDate = this.parseDate(dateTime);
                if (parsedDate) {
                    deliveries.push(parsedDate);
                }
            }
        }

        // Trier par date décroissante (plus récente en premier)
        deliveries.sort((a, b) => b - a);

        return deliveries;
    }

    // Trouver la première livraison de la session actuelle
    // Une session = bloc de livraisons sans interruption de plus de SERVICE_TIMEOUT
    getFirstDeliveryOfSession(deliveries, timeout) {
        if (!deliveries || deliveries.length === 0) return null;

        let firstOfSession = deliveries[0]; // Commencer par la plus récente

        for (let i = 1; i < deliveries.length; i++) {
            const current = deliveries[i - 1];
            const previous = deliveries[i];
            const gap = current - previous;

            if (gap > timeout) {
                // Gap trouvé, la livraison précédente (current) est le début de la session
                break;
            }

            // Pas de gap, continuer à remonter
            firstOfSession = previous;
        }

        return firstOfSession;
    }
}

module.exports = new SheetsService();
