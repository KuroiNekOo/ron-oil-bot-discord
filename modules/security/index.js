const { EmbedBuilder } = require('discord.js');
const sheetsService = require('../stats/sheets');

// Set pour suivre les alertes déjà envoyées (éviter les doublons)
const alertedContracts = new Set();

module.exports = {
    name: 'security',
    description: 'Module de sécurité - Gestion des contrats',

    // Vérifier les contrats arrivant à expiration
    async checkExpiringContracts(client) {
        const channelId = process.env.SECURITY_CHANNEL_ID;
        if (!channelId) {
            console.log('[Security] SECURITY_CHANNEL_ID non configuré, vérification ignorée');
            return;
        }

        const alertHours = parseInt(process.env.CONTRACT_ALERT_HOURS) || 24;
        const alertMs = alertHours * 60 * 60 * 1000;
        const now = new Date();

        console.log(`[Security] Vérification des contrats - Alerte si expiration dans ${alertHours}h`);

        const employees = sheetsService.getEmployeesDirectory();
        const expiringContracts = [];

        for (const employee of employees) {
            if (!employee.contractEndDate) continue;

            const timeUntilExpiry = employee.contractEndDate - now;
            const hoursUntilExpiry = Math.round(timeUntilExpiry / (60 * 60 * 1000));

            // Log pour déboguer
            console.log(`[Security] ${employee.name}: fin contrat = ${employee.contractEndDate.toLocaleString('fr-FR')}, dans ${hoursUntilExpiry}h`);

            // Créer une clé unique pour cette alerte (nom + date)
            const alertKey = `${employee.nameLower}_${employee.contractEndDate.toISOString()}`;

            // Vérifier si on a déjà envoyé cette alerte
            if (alertedContracts.has(alertKey)) continue;

            // Cas 1: Contrat expiré ou expire aujourd'hui (rouge)
            if (timeUntilExpiry <= 0) {
                expiringContracts.push({ ...employee, isExpired: true });
                alertedContracts.add(alertKey);
            }
            // Cas 2: Contrat expire dans les X heures configurées (orange)
            else if (timeUntilExpiry <= alertMs) {
                expiringContracts.push({ ...employee, isExpired: false });
                alertedContracts.add(alertKey);
            }
        }

        if (expiringContracts.length === 0) {
            return;
        }

        // Envoyer les notifications
        try {
            const channel = await client.channels.fetch(channelId);
            if (!channel) {
                console.error('[Security] Salon de notification introuvable:', channelId);
                return;
            }

            for (const employee of expiringContracts) {
                const isExpired = employee.isExpired;
                const title = isExpired ? 'Contrat expiré' : 'Contrat arrivant à expiration';
                const description = isExpired
                    ? `Le contrat de **${employee.name}** est expiré !`
                    : `Le contrat de **${employee.name}** arrive à son terme.`;
                const color = isExpired ? 0xFF0000 : 0xFFA500; // Rouge si expiré, Orange sinon

                const embed = new EmbedBuilder()
                    .setTitle(title)
                    .setDescription(description)
                    .addFields(
                        { name: 'Date de fin', value: this.formatDate(employee.contractEndDate), inline: true }
                    )
                    .setColor(color)
                    .setTimestamp();

                await channel.send({ embeds: [embed] });
                console.log(`[Security] Alerte envoyée pour ${employee.name} (${isExpired ? 'expiré' : 'bientôt'})`);
            }

        } catch (error) {
            console.error('[Security] Erreur lors de l\'envoi des alertes:', error);
        }
    },

    // Formater une date
    formatDate(date) {
        if (!date) return 'Non définie';
        return date.toLocaleDateString('fr-FR', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    },

    // Nettoyer les alertes anciennes (optionnel, pour libérer la mémoire)
    cleanOldAlerts() {
        const now = new Date();
        for (const alertKey of alertedContracts) {
            const dateStr = alertKey.split('_')[1];
            const alertDate = new Date(dateStr);
            // Supprimer les alertes de contrats expirés depuis plus de 7 jours
            if (now - alertDate > 7 * 24 * 60 * 60 * 1000) {
                alertedContracts.delete(alertKey);
            }
        }
    },

    // Pas de commande pour ce module (uniquement automatique)
    async execute(message, args) {
        await message.reply('Ce module fonctionne automatiquement. Aucune commande disponible.');
    }
};
