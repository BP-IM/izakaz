const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../restaurant/pages/orders/services/order-calculation-service.js');
require('../restaurant/pages/orders/utils/order-calculator.js');
const service = window.IZAKAZOrdersCalculationService;
const calculator = window.IZAKAZOrdersCalculator;
const product = { id: 7 };
const rows = [{ id: 'plan', delivery_date: '2026-12-24', items: [{ product_id: '7', cases: 5, units_per_case: 2 }] }];
const filters = { restaurantId: 'restaurant', supplier:'ABL', fromDate:'2026-12-23', toDate:'2026-12-26' };

function fakeDb(overrides = {}) {
    const calls = [];
    return { calls, from(table) {
        calls.push(['from',table]);
        const q = { then(resolve, reject) {
            return Promise.resolve(overrides[table] || { data: [], error: null }).then(resolve, reject);
        } };
        for (const method of ['select','eq','is','gte','lte','in','order','limit','range']) {
            q[method] = (...args) => { calls.push([method,...args]); return q; };
        }
        return q;
    } };
}

test('loads active, unlinked plans scoped to supplier, restaurant and forecast date', async () => {
    const db = fakeDb({ planned_deliveries: { data: rows } });
    const [plan] = await service.loadPlannedDeliveries(db,filters);
    assert.equal(plan.items[0].orderedUnits,10);
    for (const c of [['eq','restaurant_id','restaurant'],['eq','supplier','ABL'],
                     ['eq','status','planned'],['is','linked_order_id',null],
                     ['gte','delivery_date','2026-12-23'],['lte','delivery_date','2026-12-26']]) {
        assert.ok(db.calls.some(x => JSON.stringify(x) === JSON.stringify(c)), c.join(' '));
    }
});

test('adds boxes as base units only from the day after planned arrival', async () => {
    const [plan] = await service.loadPlannedDeliveries(fakeDb({planned_deliveries:{data:rows}}),filters);
    const deliveries = service.buildForecastDeliveries([],filters.fromDate,null,[product],[plan]);
    assert.deepEqual(deliveries, [{ productId:7, deliveryDate:'2026-12-24', quantity:10, source:'manual_plan', includedInStock:false }]);
    const forecast = calculator.calculateForecast({
        countDate:filters.fromDate, coverageEnd:filters.toDate, initialStock:0,
        weeklyUsage:{ monday:0,tuesday:0,wednesday:0,thursday:0,friday:0,saturday:0,sunday:0 }, deliveries
    });
    assert.equal(forecast.days.find(day => day.date === '2026-12-24').incoming, 0);
    assert.equal(forecast.days.find(day => day.date === '2026-12-25').incoming, 10);
});

test('same-day suppresses counted plans and adds explicitly uncounted plans once', async () => {
    const [plan] = await service.loadPlannedDeliveries(fakeDb({planned_deliveries:{data:rows}}),filters);
    assert.equal(service.buildForecastDeliveries([],plan.deliveryDate,true,[product],[plan]).length,0);
    assert.equal(service.buildForecastDeliveries([],plan.deliveryDate,false,[product],[plan])[0].quantity,10);
});

test('a separately planned delivery may share a date with a confirmed order', async () => {
    const [plan] = await service.loadPlannedDeliveries(fakeDb({planned_deliveries:{data:rows}}),filters);
    const order = {orderId:'order',deliveryDate:plan.deliveryDate,items:[{productId:7,orderedUnits:6,orderUnit:'case'}]};
    assert.equal(service.buildForecastDeliveries([order],filters.fromDate,null,[product],[plan])
        .reduce((n,row) => n+row.quantity,0),16);
    const plansAfterLink = await service.loadPlannedDeliveries(fakeDb(),filters);
    assert.equal(service.buildForecastDeliveries([order],filters.fromDate,null,[product],plansAfterLink)
        .reduce((n,row) => n+row.quantity,0),6);
});

test('pre-migration missing table is compatible; authorization errors stay visible', async () => {
    assert.deepEqual(await service.loadPlannedDeliveries(fakeDb({planned_deliveries:{error:{code:'PGRST205'}}}), filters), []);
    await assert.rejects(service.loadPlannedDeliveries(fakeDb({planned_deliveries:{error:{code:'42501',message:'denied'}}}),filters),/denied/);
});

test('loadCalculationData includes plans from the database', async () => {
    const db = fakeDb({ planned_deliveries: { data: rows } });
    const result = await service.loadCalculationData(db,{...filters,products:[]});
    assert.ok(db.calls.some(x => x[0] === 'from' && x[1] === 'planned_deliveries'));
    assert.deepEqual(result.forecastDeliveries, []);
});
