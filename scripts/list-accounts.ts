import 'dotenv/config';
import { runAsOwner } from '../src/services/userService';
import { listActivePaymentAccounts } from '../src/services/paymentAccountService';

async function main() {
    const accounts = await listActivePaymentAccounts();
    console.log(JSON.stringify(accounts.map((a) => ({ name: a.name, type: a.accountType })), null, 2));
    process.exit(0);
}

runAsOwner(main);
