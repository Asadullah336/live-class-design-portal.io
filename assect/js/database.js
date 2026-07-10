const DBConnector = {

    async loadData(key) {
        const response = await fetch('/load-data');
        const db = await response.json();
        return db[key] || [];
    },

    async saveData(data, key) {
        await fetch('/save-data', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ key, data })
        });
    }
};