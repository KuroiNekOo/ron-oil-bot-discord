require('dotenv').config();
const { Client, GatewayIntentBits, Events, Collection, EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');

const PREFIX = process.env.PREFIX || '!';
const RELOAD_INTERVAL = (parseInt(process.env.RELOAD_INTERVAL_MINUTES) || 30) * 60 * 1000;
const PERIOD_START_HOUR = parseInt(process.env.PERIOD_START_HOUR) || 18;

// Créer le client Discord avec les intents nécessaires
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ]
});

// Collection pour stocker les commandes
client.commands = new Collection();

// Charger les modules et leurs commandes
const modulesPath = path.join(__dirname, 'modules');
const modulesFolders = fs.readdirSync(modulesPath);

for (const folder of modulesFolders) {
    // Charger le module principal (index.js)
    const modulePath = path.join(modulesPath, folder, 'index.js');
    if (fs.existsSync(modulePath)) {
        const module = require(modulePath);
        if ('name' in module && 'execute' in module) {
            client.commands.set(module.name, module);
            console.log(`Module chargé: ${module.name}`);
        }
    }

    // Charger les commandes supplémentaires du module (dossier commands/)
    const commandsPath = path.join(modulesPath, folder, 'commands');
    if (fs.existsSync(commandsPath)) {
        const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));
        for (const file of commandFiles) {
            const command = require(path.join(commandsPath, file));
            if ('name' in command && 'execute' in command) {
                client.commands.set(command.name, command);
                console.log(`Commande chargée: ${command.name}`);
            }
        }
    }
}

// Référence au sheetsService pour le rechargement périodique
let sheetsService = null;
try {
    sheetsService = require('./modules/stats/sheets');
} catch (e) {
    console.log('Module stats non trouvé, rechargement périodique désactivé');
}

// Référence au module security pour la vérification des contrats
let securityModule = null;
try {
    securityModule = require('./modules/security');
} catch (e) {
    console.log('Module security non trouvé, vérification des contrats désactivée');
}

// Variable pour éviter les envois multiples
let lastAutoSendDate = null;

// Construire les champs de l'embed avec les primes spéciales
function buildStatsFields(stat, currency) {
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

    return fields;
}

// Créer un embed pour le statut de paiement (IBAN)
function createPaymentEmbed(primeFinale, iban) {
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
}

// Fonction pour envoyer automatiquement les stats dans les salons privés
async function autoSendStatsEmployes() {
    if (!sheetsService) return;

    const currency = process.env.CURRENCY_SYMBOL || '€';

    try {
        console.log('Envoi automatique des stats hebdomadaires...');

        const { period, stats, palierData } = await sheetsService.calculateAllStats();
        const employeesDirectory = sheetsService.getEmployeesDirectory();

        if (stats.length === 0) {
            console.log('Aucune donnée à envoyer');
            return;
        }

        // Sauvegarder les stats dans le fichier JSON (uniquement lors de l'envoi automatique)
        sheetsService.saveStatsForPeriod(period, stats, palierData);

        // Formater les dates
        const formatDate = (date) => {
            return date.toLocaleDateString('fr-FR', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
        };

        let sentCount = 0;
        let errorCount = 0;

        for (const stat of stats) {
            const employeeInfo = employeesDirectory.find(
                emp => emp.nameLower === stat.name.toLowerCase()
            );

            if (!employeeInfo || !employeeInfo.privateChannelId) {
                errorCount++;
                continue;
            }

            try {
                const channel = await client.channels.fetch(employeeInfo.privateChannelId);

                if (!channel) {
                    errorCount++;
                    continue;
                }

                const statsEmbed = new EmbedBuilder()
                    .setTitle(`Statistiques de ${stat.name}`)
                    .setDescription(`**Période:** ${formatDate(period.startDate)} → ${formatDate(period.endDate)}`)
                    .setColor(stat.primeFinale >= 0 ? 0x00FF00 : 0xFF0000)
                    .addFields(buildStatsFields(stat, currency))
                    .setTimestamp();

                // Créer l'embed de paiement (IBAN)
                const paymentEmbed = createPaymentEmbed(stat.primeFinale, employeeInfo.iban);

                await channel.send({ embeds: [statsEmbed, paymentEmbed] });
                sentCount++;

            } catch (channelError) {
                console.error(`Erreur envoi auto salon ${employeeInfo.privateChannelId}:`, channelError.message);
                errorCount++;
            }
        }

        console.log(`Envoi automatique terminé: ${sentCount} stats envoyées, ${errorCount} erreurs`);

        // Incrémenter le numéro de semaine APRÈS l'envoi des stats
        try {
            const newWeek = await sheetsService.incrementWeekNumber();
            console.log(`Passage à la semaine ${newWeek}`);
        } catch (weekError) {
            console.error('Erreur lors de l\'incrémentation de la semaine:', weekError);
        }

    } catch (error) {
        console.error('Erreur lors de l\'envoi automatique des stats:', error);
    }
}

// Vérifier si c'est le moment d'envoyer les stats (dimanche à PERIOD_START_HOUR:00:00)
function checkAutoSend() {
    const now = new Date();
    const currentDay = now.getDay(); // 0 = dimanche
    const currentHour = now.getHours();
    const currentMinute = now.getMinutes();

    // Vérifier si c'est dimanche à PERIOD_START_HOUR:00 (envoi immédiat, plus besoin d'attendre)
    if (currentDay === 0 &&
        currentHour === PERIOD_START_HOUR &&
        currentMinute === 0) {

        // Créer une clé unique pour cette date (pour éviter les envois multiples)
        const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;

        if (lastAutoSendDate !== dateKey) {
            lastAutoSendDate = dateKey;
            autoSendStatsEmployes();
        }
    }
}

// Événement quand le bot est prêt
client.once(Events.ClientReady, async (readyClient) => {
    console.log(`Bot connecté en tant que ${readyClient.user.tag}`);
    console.log(`Préfixe des commandes: ${PREFIX}`);

    // Configurer le rechargement périodique des employés
    if (sheetsService) {
        console.log(`Rechargement automatique des employés toutes les ${RELOAD_INTERVAL / 60000} minutes`);

        // Charger les employés au démarrage
        try {
            const count = await sheetsService.reloadEmployeesDirectory();
            console.log(`Chargement initial: ${count} employés chargés`);

            // Vérification initiale des contrats au démarrage
            if (securityModule) {
                console.log('[Security] Vérification initiale des contrats...');
                await securityModule.checkExpiringContracts(client);
            }
        } catch (error) {
            console.error('Erreur lors du chargement initial:', error);
        }

        setInterval(async () => {
            try {
                const count = await sheetsService.reloadEmployeesDirectory();
                console.log(`Rechargement périodique: ${count} employés chargés`);

                // Vérifier les contrats arrivant à expiration
                if (securityModule) {
                    await securityModule.checkExpiringContracts(client);
                }
            } catch (error) {
                console.error('Erreur lors du rechargement périodique:', error);
            }
        }, RELOAD_INTERVAL);

        // Configurer l'envoi automatique des stats chaque dimanche
        console.log(`Envoi automatique des stats chaque dimanche à ${PERIOD_START_HOUR}:00:00`);
        setInterval(checkAutoSend, 10000); // Vérifier toutes les 10 secondes
    }
});

// Gérer les messages (commandes préfixées)
client.on(Events.MessageCreate, async (message) => {
    // Ignorer les messages des bots
    if (message.author.bot) return;

    // Vérifier si le message commence par le préfixe
    if (!message.content.startsWith(PREFIX)) return;

    // Parser la commande et les arguments
    const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
    const commandName = args.shift().toLowerCase();

    // Trouver la commande
    const command = client.commands.get(commandName);

    if (!command) return;

    try {
        await command.execute(message, args);
    } catch (error) {
        console.error(`Erreur lors de l'exécution de ${commandName}:`, error);
        await message.reply('Une erreur est survenue lors de l\'exécution de cette commande.');
    }
});

// Connexion du bot avec le token
client.login(process.env.DISCORD_TOKEN);
