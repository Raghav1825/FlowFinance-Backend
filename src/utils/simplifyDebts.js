const simplifyDebts = (netBalances) => {
    const creditors = [];
    const debtors = [];

    for (const [userId, balance] of Object.entries(netBalances || {})) {
        const cents = Math.round(Number(balance) * 100);

        if (cents > 0) {
            creditors.push({ userId, amount: cents });
        } else if (cents < 0) {
            debtors.push({ userId, amount: Math.abs(cents) });
        }
    }

    const settlements = [];

    while (creditors.length > 0 && debtors.length > 0) {
        // Always match the largest creditor with the largest debtor
        creditors.sort((a, b) => b.amount - a.amount);
        debtors.sort((a, b) => b.amount - a.amount);

        const creditor = creditors[0];
        const debtor = debtors[0];

        const settledCents = Math.min(creditor.amount, debtor.amount);

        if (settledCents > 0) {
            settlements.push({
                from: debtor.userId,
                to: creditor.userId,
                amount: settledCents / 100
            });
        }

        creditor.amount -= settledCents;
        debtor.amount -= settledCents;

        if (creditor.amount === 0) creditors.shift();
        if (debtor.amount === 0) debtors.shift();
    }

    return settlements;
};

export { simplifyDebts };
