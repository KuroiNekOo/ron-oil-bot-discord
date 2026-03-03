const { EmbedBuilder } = require('discord.js');
const sheetsService = require('./sheets');

module.exports = {
    name: 'stats',
    description: 'Afficher les statistiques des employés',

    async execute(message, args) {
        const subcommand = args[0]?.toLowerCase();

        if (subcommand === 'all') {
            await this.handleStatsAll(message);
        } else if (subcommand === 'employes') {
            await this.handleStatsEmployes(message);
        } else if (args[0]) {
            // C'est soit un ID Discord, soit une mention
            await this.handleStatsUser(message, args[0]);
        } else {
            await message.reply(`Utilisation:\n\`${process.env.PREFIX}stats all\` - Stats de tous les employés\n\`${process.env.PREFIX}stats employes\` - Envoyer les stats dans les salons privés\n\`${process.env.PREFIX}stats <@user>\` - Stats d'un employé`);
        }
    },

    // Formater les dates
    formatDate(date) {
        return date.toLocaleDateString('fr-FR', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    },

    // Créer un embed pour les stats d'un employé
    createStatsEmbed(stat, period, currency) {
        const fields = [
            { name: 'Livraisons', value: `${stat.livraisons}`, inline: true },
            { name: 'Gain employé', value: `${stat.gainEmploye.toFixed(2)} ${currency}`, inline: true },
            { name: 'Prime', value: `${stat.prime.toFixed(2)} ${currency}`, inline: true },
            { name: 'Notes de frais', value: `+${stat.totalNotesDeFrais.toFixed(2)} ${currency}`, inline: true },
            { name: 'Rapatriements', value: `+${stat.totalRapatriements.toFixed(2)} ${currency}`, inline: true },
            { name: 'Fourrières', value: `-${stat.totalFourrieres.toFixed(2)} ${currency}`, inline: true },
        ];

        // Ajouter les primes spéciales si l'employé est sur le podium
        if (stat.podiumPlace) {
            const placeEmoji = stat.podiumPlace === 1 ? '🥇' : stat.podiumPlace === 2 ? '🥈' : '🥉';
            fields.push({ name: `${placeEmoji} Prime Podium`, value: `+${stat.primePodium.toFixed(2)} ${currency}`, inline: true });
            if (stat.primePalier > 0) {
                fields.push({ name: `📊 Prime Palier (Niv.${stat.palierLevel})`, value: `+${stat.primePalier.toFixed(2)} ${currency}`, inline: true });
            }
        }

        fields.push({ name: 'Prime finale', value: `**${stat.primeFinale.toFixed(2)} ${currency}**`, inline: true });

        return new EmbedBuilder()
            .setTitle(`Statistiques de ${stat.name}`)
            .setDescription(`**Période:** ${this.formatDate(period.startDate)} → ${this.formatDate(period.endDate)}`)
            .setColor(stat.primeFinale >= 0 ? 0x00FF00 : 0xFF0000)
            .addFields(fields)
            .setTimestamp();
    },

    // Créer un embed pour le statut de paiement
    createPaymentEmbed(primeFinale, iban) {
        let message;
        let color;

        if (primeFinale > 0) {
            if (iban) {
                message = `💳 La prime sera versée sur l'IBAN : \`${iban}\``;
                color = 0x00FF00; // Vert
            } else {
                message = `⚠️ IBAN manquant pour le versement de la prime`;
                color = 0xFF0000; // Rouge
            }
        } else if (primeFinale === 0) {
            message = `ℹ️ Aucune prime à verser cette période`;
            color = 0x808080; // Gris
        } else {
            message = `📄 L'entreprise vous enverra une facture pour le montant dû`;
            color = 0xFFA500; // Orange
        }

        return new EmbedBuilder()
            .setDescription(message)
            .setColor(color);
    },

    async handleStatsUser(message, userArg) {
        const loadingMsg = await message.reply('Chargement des statistiques...');
        const currency = process.env.CURRENCY_SYMBOL || '€';

        try {
            // Extraire l'ID Discord (soit directement, soit depuis une mention)
            let discordId = userArg;

            // Si c'est une mention <@123456789> ou <@!123456789>
            const mentionMatch = userArg.match(/^<@!?(\d+)>$/);
            if (mentionMatch) {
                discordId = mentionMatch[1];
            }

            // Vérifier si les stats sont en cache pour la période actuelle
            const cachedStats = sheetsService.getSavedStatsForCurrentPeriod();
            let period, stat;

            if (cachedStats) {
                // Utiliser les stats du cache
                const employeeInfo = sheetsService.getEmployeeByDiscordId(discordId);
                if (!employeeInfo) {
                    await loadingMsg.edit('Aucun employé trouvé avec cet ID Discord.');
                    return;
                }

                stat = cachedStats.stats.find(s => s.name.toLowerCase() === employeeInfo.nameLower);
                if (!stat) {
                    await loadingMsg.edit('Aucune donnée trouvée pour cet employé dans le cache.');
                    return;
                }

                period = cachedStats.period;
                console.log(`[Stats] Utilisation du cache pour ${employeeInfo.name}`);
            } else {
                // Calculer en temps réel (pas de cache disponible)
                const result = await sheetsService.calculateStatsByDiscordId(discordId);

                if (result.error === 'employee_not_found') {
                    await loadingMsg.edit('Aucun employé trouvé avec cet ID Discord.');
                    return;
                }

                if (result.error === 'no_data') {
                    await loadingMsg.edit('Aucune donnée trouvée pour cet employé.');
                    return;
                }

                period = result.period;
                stat = result.stat;
                console.log(`[Stats] Calcul en temps réel (pas de cache)`);
            }

            // Récupérer l'IBAN de l'employé
            const employeeInfo = sheetsService.getEmployeeByDiscordId(discordId);
            const iban = employeeInfo?.iban || null;

            const statsEmbed = this.createStatsEmbed(stat, period, currency);
            const paymentEmbed = this.createPaymentEmbed(stat.primeFinale, iban);

            await loadingMsg.edit({ content: null, embeds: [statsEmbed, paymentEmbed] });

        } catch (error) {
            console.error('Erreur lors de la récupération des stats:', error);
            await loadingMsg.edit('Une erreur est survenue lors de la récupération des statistiques.');
        }
    },

    async handleStatsAll(message) {
        const loadingMsg = await message.reply('Chargement des statistiques...');
        const currency = process.env.CURRENCY_SYMBOL || '€';

        try {
            // Vérifier si les stats sont en cache pour la période actuelle
            const cachedStats = sheetsService.getSavedStatsForCurrentPeriod();
            let period, stats;

            if (cachedStats) {
                period = cachedStats.period;
                stats = cachedStats.stats;
                console.log(`[Stats] Utilisation du cache pour !stats all`);
            } else {
                const result = await sheetsService.calculateAllStats();
                period = result.period;
                stats = result.stats;
                console.log(`[Stats] Calcul en temps réel pour !stats all (pas de cache)`);
            }

            if (stats.length === 0) {
                await loadingMsg.edit('Aucune donnée trouvée pour cette période.');
                return;
            }

            // Créer l'embed principal
            const mainEmbed = new EmbedBuilder()
                .setTitle('Statistiques des employés')
                .setDescription(`**Période:** ${this.formatDate(period.startDate)} → ${this.formatDate(period.endDate)}`)
                .setColor(0x0099FF)
                .setTimestamp();

            await loadingMsg.edit({ content: null, embeds: [mainEmbed] });

            // Envoyer les stats de chaque employé
            for (const stat of stats) {
                // Récupérer l'IBAN de l'employé
                const employeeInfo = sheetsService.getEmployeeByName(stat.name);
                const iban = employeeInfo?.iban || null;

                const fields = [
                    { name: 'Livraisons', value: `${stat.livraisons}`, inline: true },
                    { name: 'Gain employé', value: `${stat.gainEmploye.toFixed(2)} ${currency}`, inline: true },
                    { name: 'Prime', value: `${stat.prime.toFixed(2)} ${currency}`, inline: true },
                    { name: 'Notes de frais', value: `+${stat.totalNotesDeFrais.toFixed(2)} ${currency}`, inline: true },
                    { name: 'Rapatriements', value: `+${stat.totalRapatriements.toFixed(2)} ${currency}`, inline: true },
                    { name: 'Fourrières', value: `-${stat.totalFourrieres.toFixed(2)} ${currency}`, inline: true },
                ];

                // Ajouter les primes spéciales si l'employé est sur le podium
                if (stat.podiumPlace) {
                    const placeEmoji = stat.podiumPlace === 1 ? '🥇' : stat.podiumPlace === 2 ? '🥈' : '🥉';
                    fields.push({ name: `${placeEmoji} Prime Podium`, value: `+${stat.primePodium.toFixed(2)} ${currency}`, inline: true });
                    if (stat.primePalier > 0) {
                        fields.push({ name: `📊 Prime Palier (Niv.${stat.palierLevel})`, value: `+${stat.primePalier.toFixed(2)} ${currency}`, inline: true });
                    }
                }

                fields.push({ name: 'Prime finale', value: `**${stat.primeFinale.toFixed(2)} ${currency}**`, inline: true });

                const employeeEmbed = new EmbedBuilder()
                    .setTitle(stat.name)
                    .setColor(stat.primeFinale >= 0 ? 0x00FF00 : 0xFF0000)
                    .addFields(fields);

                const paymentEmbed = this.createPaymentEmbed(stat.primeFinale, iban);

                await message.channel.send({ embeds: [employeeEmbed, paymentEmbed] });
            }

        } catch (error) {
            console.error('Erreur lors de la récupération des stats:', error);
            await loadingMsg.edit('Une erreur est survenue lors de la récupération des statistiques.');
        }
    },

    async handleStatsEmployes(message) {
        const loadingMsg = await message.reply('Envoi des statistiques dans les salons privés...');
        const currency = process.env.CURRENCY_SYMBOL || '€';

        try {
            // Vérifier si les stats sont en cache pour la période actuelle
            const cachedStats = sheetsService.getSavedStatsForCurrentPeriod();
            let period, stats;

            if (cachedStats) {
                period = cachedStats.period;
                stats = cachedStats.stats;
                console.log(`[Stats] Utilisation du cache pour !stats employes`);
            } else {
                const result = await sheetsService.calculateAllStats();
                period = result.period;
                stats = result.stats;
                console.log(`[Stats] Calcul en temps réel pour !stats employes (pas de cache)`);
            }

            const employeesDirectory = sheetsService.getEmployeesDirectory();

            if (stats.length === 0) {
                await loadingMsg.edit('Aucune donnée trouvée pour cette période.');
                return;
            }

            let sentCount = 0;
            let errorCount = 0;
            const errors = [];

            for (const stat of stats) {
                // Trouver l'employé dans le répertoire pour avoir son salon privé et son IBAN
                const employeeInfo = employeesDirectory.find(
                    emp => emp.nameLower === stat.name.toLowerCase()
                );

                if (!employeeInfo || !employeeInfo.privateChannelId) {
                    errors.push(`${stat.name}: pas de salon privé configuré`);
                    errorCount++;
                    continue;
                }

                try {
                    // Récupérer le salon
                    const channel = await message.client.channels.fetch(employeeInfo.privateChannelId);

                    if (!channel) {
                        errors.push(`${stat.name}: salon introuvable`);
                        errorCount++;
                        continue;
                    }

                    // Créer et envoyer les embeds (stats + paiement)
                    const statsEmbed = this.createStatsEmbed(stat, period, currency);
                    const paymentEmbed = this.createPaymentEmbed(stat.primeFinale, employeeInfo.iban);
                    await channel.send({ embeds: [statsEmbed, paymentEmbed] });
                    sentCount++;

                } catch (channelError) {
                    console.error(`Erreur envoi salon ${employeeInfo.privateChannelId}:`, channelError.message);
                    errors.push(`${stat.name}: erreur d'envoi`);
                    errorCount++;
                }
            }

            // Message de résumé
            let summary = `Envoi terminé ! ${sentCount} stats envoyées.`;
            if (errorCount > 0) {
                summary += `\n${errorCount} erreur(s):\n- ${errors.join('\n- ')}`;
            }

            await loadingMsg.edit(summary);

        } catch (error) {
            console.error('Erreur lors de l\'envoi des stats:', error);
            await loadingMsg.edit('Une erreur est survenue lors de l\'envoi des statistiques.');
        }
    }
};
