import '../../wealthos-source/node_modules/@angular/compiler/fesm2022/compiler.mjs';
import assert from 'node:assert/strict';
import {AppComponent} from '../../wealthos-source/apps/web/src/app.component';
import {validateFinancialState} from '../../lib/financial-state';
import {appendCurrentRecurring} from '../../lib/recurring-posting';
Object.assign(globalThis,{document:{documentElement:{dataset:{}},visibilityState:'visible',activeElement:{isConnected:true,focus(){}},querySelector(){return null;},querySelectorAll(){return [];}},history:{replaceState(){}}});
let today='2026-12-15';
class TestApp extends AppComponent{override async initializeAuth(){}override async loadPortfolioQuotes(){}override recurringToday(){return today;}override notify(message:string){this.toast=message;}}
const account={id:crypto.randomUUID(),name:'Principal',institution:'Banco',color:'#326da0',openingBalanceCents:100000};
const other={...account,id:crypto.randomUUID(),name:'VR',balanceGroup:'SEPARATE',openingBalanceCents:50000};
const goal={id:crypto.randomUUID(),name:'Viagem',targetCents:500000,savedCents:100000,icon:'goals'};
let stored=validateFinancialState({accounts:[account,other],transactions:[],budgets:[],goals:[goal]}),revision=1,puts=0;
globalThis.fetch=async(input,init)=>{
 if(String(input)==='/api/portfolio')return Response.json({holdings:[]});
 if(String(input)==='/api/finance/recurring'){const result=appendCurrentRecurring(stored,today);if(result.recurringPosted){stored=result.state;revision++;}return Response.json({state:structuredClone(stored),revision,recurringPosted:result.recurringPosted});}
 assert.equal(String(input),'/api/finance');if(init?.method==='GET')return Response.json({state:structuredClone(stored),revision});assert.equal(init?.method,'PUT');
 const body=JSON.parse(String(init.body));assert.equal(body.revision,revision);puts++;
 stored=appendCurrentRecurring(validateFinancialState(body.state),today).state;revision++;
 return Response.json({state:structuredClone(stored),revision});
};
const app=new TestApp({runOutsideAngular:(work:()=>void)=>work(),run:(work:()=>void)=>work()} as never);
await app.applyUser({id:'test',name:'Teste',email:'test@example.invalid',provider:'email'});
const fill=(fields:Partial<typeof app.draft>)=>{app.draft={...app.draft,...fields};};

// 1. A plain transaction, then edit it: same id and idempotency key, balance recalculated once.
app.openModal('transaction');fill({description:'Mercado',amount:'100,00',accountId:account.id,date:'2026-12-10',category:'Alimentação'});await app.save();
assert.equal(app.state.transactions.length,1);assert.equal(app.totalBalance,90000);
const original=app.state.transactions[0];
app.openTransaction(original);assert.equal(app.modal,'transaction');assert.equal(app.editingTransactionId,original.id);
assert.equal(app.draft.amount,'100,00');assert.equal(app.draft.description,'Mercado');
fill({description:'Mercado do mês',amount:'123,45',date:'2026-12-11'});await app.save();
assert.equal(app.error,'');assert.equal(app.modal,null);assert.equal(app.state.transactions.length,1);
const edited=app.state.transactions[0];
assert.equal(edited.id,original.id);assert.equal(edited.idempotencyKey,original.idempotencyKey);
assert.equal(edited.amountCents,12345);assert.equal(edited.description,'Mercado do mês');assert.equal(edited.date,'2026-12-11');
assert.equal(app.totalBalance,100000-12345);assert.equal(app.editingTransactionId,'');

// 2. Moving the entry to another account and switching it to income recalculates both balances.
app.openTransaction(edited);fill({accountId:other.id,type:'INCOME',category:'Salário'});await app.save();
assert.equal(app.totalBalance,100000);assert.equal(app.separateBalance,50000+12345);

// 3. Reversed entries cannot be edited, not even by forcing the save.
await app.reverse(app.state.transactions[0]);assert.equal(app.separateBalance,50000);
app.openTransaction(app.state.transactions[0]);assert.equal(app.modal,null);
app.openModal('transaction');app.editingTransactionId=app.state.transactions[0].id;fill({description:'x',amount:'1,00',accountId:account.id,date:'2026-12-11'});await app.save();
assert.match(app.error,/estornados/);assert.equal(app.state.transactions[0].amountCents,12345);app.closeModal();

// 4. New expense saved as monthly recurring: one entry now, one rule, never posted twice.
app.openModal('transaction');assert.equal(app.draft.category,'Alimentação');
fill({description:'Internet',amount:'99,90',accountId:account.id,date:'2026-12-05',category:'Gasto fixo',fixedCategory:'Moradia',fixedFrequency:'MONTHLY'});await app.save();
assert.equal(app.error,'');assert.equal(app.recurringRules.length,1);
const monthly=app.recurringRules[0];assert.equal(monthly.day,5);assert.equal(monthly.startMonth,'2026-12');assert.equal(monthly.frequency,undefined);assert.equal(monthly.amountCents,9990);assert.equal(monthly.category,'Moradia');
const linked=app.state.transactions.find(t=>t.description==='Internet')!;assert.equal(linked.recurringRuleId,monthly.id);assert.equal(linked.recurringMonth,'2026-12');assert.equal(linked.category,'Moradia');
assert.equal(app.totalBalance,100000-9990);
await app.syncRecurringWhenDue();assert.equal(app.state.transactions.filter(t=>t.recurringRuleId===monthly.id).length,1);assert.equal(app.totalBalance,100000-9990);
today='2027-01-05';await app.syncRecurringWhenDue();
assert.equal(app.state.transactions.filter(t=>t.recurringRuleId===monthly.id).length,2);assert.equal(app.totalBalance,100000-2*9990);

// 5. Entry created from a recurring rule keeps its month and stays an expense when edited.
const fromRule=app.state.transactions.find(t=>t.recurringRuleId===monthly.id&&t.recurringMonth==='2027-01')!;
app.openTransaction(fromRule);assert.equal(app.editingTransactionFromRule,true);
fill({date:'2027-02-05'});await app.save();assert.match(app.error,/gasto fixo/);assert.equal(app.state.transactions.find(t=>t.id===fromRule.id)!.date,'2027-01-05');
fill({date:'2027-01-20',amount:'105,00'});await app.save();assert.equal(app.error,'');
assert.equal(app.state.transactions.find(t=>t.id===fromRule.id)!.amountCents,10500);assert.equal(app.state.transactions.find(t=>t.id===fromRule.id)!.recurringMonth,'2027-01');
today='2026-12-15';

// 6. New expense saved as annual recurring: only due in its own month each year.
app.openModal('transaction');fill({description:'IPVA',amount:'1.500,00',accountId:account.id,date:'2026-12-12',category:'Gasto fixo',fixedCategory:'Transporte',fixedFrequency:'ANNUAL'});await app.save();
const annual=app.recurringRules.find(r=>r.description==='IPVA')!;assert.equal(annual.frequency,'ANNUAL');assert.equal(annual.startMonth,'2026-12');assert.equal(annual.day,12);
app.month='2027-01';assert.equal(app.scheduledRecurring.some(r=>r.id===annual.id),false);assert.match(app.recurringStatus(annual),/Próximo vencimento/);
app.month='2027-12';assert.equal(app.scheduledRecurring.some(r=>r.id===annual.id),true);assert.equal(app.dueRecurring.some(r=>r.id===annual.id),true);
assert.equal(app.recurringAmountSuffix(annual),'/ ano');assert.match(app.recurringScheduleLabel(annual),/^Todo ano em /);
const beforeAnnual=app.state.transactions.length;today='2027-12-12';await app.syncRecurringWhenDue();
assert.equal(app.state.transactions.length,beforeAnnual+2);/* IPVA anual + Internet mensal vencem em dez/2027 */assert.equal(app.state.transactions.filter(t=>t.recurringRuleId===annual.id).length,2);assert.equal(app.state.transactions.filter(t=>t.recurringRuleId===monthly.id&&t.recurringMonth==='2027-12').length,1);

// 7. Annual rule created straight from the fixed-expense form.
today='2026-12-15';app.month='2026-12';app.openRecurring();
app.recurringDraft={id:'',description:'Seguro',amount:'2.400,00',accountId:account.id,category:'Outros',day:20,startMonth:'2026-12',endMonth:'',active:true,frequency:'ANNUAL'};await app.save();
const seguro=app.recurringRules.find(r=>r.description==='Seguro')!;assert.equal(seguro.frequency,'ANNUAL');
assert.equal(app.state.transactions.filter(t=>t.recurringRuleId===seguro.id).length,0);
today='2026-12-20';await app.syncRecurringWhenDue();assert.equal(app.state.transactions.filter(t=>t.recurringRuleId===seguro.id).length,1);
app.openRecurring(seguro);assert.equal(app.recurringDraft.frequency,'ANNUAL');
app.recurringDraft={...app.recurringDraft,frequency:'MONTHLY'};await app.save();assert.equal(app.recurringRules.find(r=>r.id===seguro.id)!.frequency,undefined);

// 8. Income never creates a recurring rule.
const rulesBefore=app.recurringRules.length;app.openModal('transaction');fill({type:'INCOME',category:'Salário',description:'Bônus',amount:'10,00',accountId:account.id,date:'2026-12-14'});await app.save();
assert.equal(app.error,'');assert.equal(app.recurringRules.length,rulesBefore);
// 9. "Sonhos e metas": the money leaves the account and goes straight into the chosen goal.
const goalOf=()=>app.state.goals[0].savedCents;const principal=()=>app.accountBalance(app.state.accounts[0]);
app.openModal('transaction');app.chooseTransactionCategory('Sonhos e metas');assert.equal(app.draft.goalId,goal.id);
const balanceBefore=principal(),countBefore=app.state.transactions.length;
fill({description:'Guardar viagem',amount:'200,00',accountId:account.id,date:'2026-12-15'});await app.save();
assert.equal(app.error,'');assert.equal(goalOf(),120000);assert.equal(principal(),balanceBefore-20000);
const toGoal=app.state.transactions.find(t=>t.description==='Guardar viagem')!;assert.equal(toGoal.goalId,goal.id);assert.equal(toGoal.category,'Sonhos e metas');assert.equal(toGoal.type,'EXPENSE');
// Over the goal target: nothing is saved anywhere.
app.openModal('transaction');app.chooseTransactionCategory('Sonhos e metas');fill({description:'Demais',amount:'4.000,00',accountId:account.id,date:'2026-12-15'});await app.save();
assert.match(app.error,/ultrapassa/);assert.equal(goalOf(),120000);assert.equal(app.state.transactions.length,countBefore+1);app.closeModal();
// No goal chosen.
app.openModal('transaction');app.chooseTransactionCategory('Sonhos e metas');fill({description:'Sem meta',amount:'10,00',accountId:account.id,goalId:''});await app.save();
assert.match(app.error,/meta/);assert.equal(app.state.transactions.length,countBefore+1);app.closeModal();
// Editing the amount adjusts the goal by the difference; the destination cannot be turned into another category.
app.openTransaction(toGoal);assert.equal(app.editingGoalTransaction?.id,toGoal.id);
fill({amount:'250,00'});await app.save();assert.equal(app.error,'');assert.equal(goalOf(),125000);assert.equal(principal(),balanceBefore-25000);
app.openTransaction(app.state.transactions.find(t=>t.id===toGoal.id)!);fill({category:'Lazer'});await app.save();assert.match(app.error,/meta/);assert.equal(goalOf(),125000);app.closeModal();
app.openTransaction(app.state.transactions.find(t=>t.id===toGoal.id)!);fill({amount:'9.000,00'});await app.save();assert.match(app.error,/ultrapassa/);assert.equal(goalOf(),125000);app.closeModal();
// Reversing returns the money from the goal to the account.
await app.reverse(app.state.transactions.find(t=>t.id===toGoal.id)!);
assert.equal(goalOf(),100000);assert.equal(principal(),balanceBefore);assert.match(app.toast,/meta/);
// The server validation accepts goal transfers and rejects them as income.
validateFinancialState(stored);assert.throws(()=>validateFinancialState({...stored,transactions:stored.transactions.map(t=>t.goalId?{...t,type:'INCOME'}:t)}),/meta/);

console.log('Transaction edit, recurring-from-transaction and annual recurrence passed.');
