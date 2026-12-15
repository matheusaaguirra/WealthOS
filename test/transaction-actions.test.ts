import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
test('editing a transaction and saving it as a recurring expense keep balances, ids and monthly posting consistent',()=>{
 execFileSync(process.execPath,['--import','tsx','test/fixtures/transaction-actions.ts'],{env:{...process.env,TSX_TSCONFIG_PATH:'wealthos-source/apps/web/tsconfig.json'},timeout:20000,stdio:'pipe'});
});
