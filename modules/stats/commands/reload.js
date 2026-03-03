const sheetsService = require('../sheets');

module.exports = {
    name: 'reload',
    description: 'Recharger la liste des employés depuis Google Sheets',

    async execute(message, args) {
        const loadingMsg = await message.reply('Rechargement des employés...');

        try {
            const count = await sheetsService.reloadEmployeesDirectory();
            await loadingMsg.edit(`Rechargement terminé ! ${count} employés chargés.`);
        } catch (error) {
            console.error('Erreur lors du rechargement:', error);
            await loadingMsg.edit('Une erreur est survenue lors du rechargement.');
        }
    }
};
