/* product_change — choose product from assigned restaurant catalog */
import { $, numberValue, fillOptions } from './requests-utils.js';

export async function loadProductCatalog(ctx) {
  const { data: assigned, error } = await ctx.db.from('restaurant_products')
    .select('product_id').eq('restaurant_id', ctx.restaurantId)
    .eq('is_active', true).limit(5000);
  if (error) throw error;
  const ids = [...new Set((assigned || []).map(item => item.product_id))];
  const products = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error: err } = await ctx.db.from('products')
      .select('id,iiko_code,name,category_id,unit,is_active')
      .in('id', ids.slice(i, i + 150));
    if (err) throw err;
    products.push(...(data || []).filter(p => p.is_active));
  }
  ctx.products = products.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  renderProductOptions(ctx);
}

export function renderProductOptions(ctx) {
  const select = $(ctx, '#rrExistingProduct');
  const oldId = select.value;
  const needle = $(ctx, '#rrProductSearch').value.trim().toLowerCase();
  const rows = ctx.products.filter(p => (p.iiko_code + ' ' + p.name).toLowerCase().includes(needle));
  select.replaceChildren(new Option('Выберите товар', ''));
  for (const product of rows.slice(0, 300)) {
    select.add(new Option(product.iiko_code + ' — ' + product.name, product.id));
  }
  if (rows.some(p => p.id === oldId)) select.value = oldId;
  displayProduct(ctx);
}

export async function displayProduct(ctx) {
  const id = $(ctx, '#rrExistingProduct').value;
  const info = $(ctx, '#rrProductInfo');
  if (!id) { info.textContent = 'Выберите товар, чтобы увидеть текущие значения.'; return; }
  const product = ctx.products.find(p => p.id === id);
  if (!product) return;
  const version = ++ctx.productVersion;
  ctx.packaging.delete(id);
  info.textContent = 'Загрузка параметров...';
  try {
    const { data, error } = await ctx.db.from('product_packaging')
      .select('units_per_case,units_per_sleeve').eq('product_id', id).maybeSingle();
    if (error) throw error;
    if (ctx.disposed || version !== ctx.productVersion || $(ctx, '#rrExistingProduct').value !== id) return;
    ctx.packaging.set(id, data || {});
    const category = ctx.categories.find(c => c.id === product.category_id)?.name || '—';
    info.textContent = `Сейчас: ${product.iiko_code} | категория: ${category} | ед.: ${product.unit} | кейс: ${data?.units_per_case ?? '—'} | сливс: ${data?.units_per_sleeve ?? '—'}`;
  } catch (error) {
    if (!ctx.disposed && version === ctx.productVersion) info.textContent = 'Ошибка: ' + error.message;
  }
}

export async function prepareProductChange(ctx) {
  const id = $(ctx, '#rrExistingProduct').value;
  const product = ctx.products.find(p => p.id === id);
  if (!product || !ctx.packaging.has(id)) throw new Error('Выберите товар и дождитесь его загрузки');
  const pack = ctx.packaging.get(id);
  const changes = {}, expected = {};
  const candidates = [
    ['category_id', $(ctx, '#rrChangeCategory').value || null, product.category_id],
    ['unit', $(ctx, '#rrChangeUnit').value || null, product.unit],
    ['units_per_case', numberValue($(ctx, '#rrChangeCase'), 'Кейс'), pack.units_per_case ?? null],
    ['units_per_sleeve', numberValue($(ctx, '#rrChangeSleeve'), 'Сливс'), pack.units_per_sleeve ?? null]
  ];
  for (const [key, proposed, original] of candidates) {
    if (proposed !== null && proposed !== undefined && String(proposed) !== String(original ?? '')) {
      expected[key] = original ?? null;
      changes[key] = proposed;
    }
  }
  if (!Object.keys(changes).length) throw new Error('Укажите хотя бы одно отличающееся значение');
  return { operation:'update_product', product_id: product.id, iiko_code: product.iiko_code, expected, changes };
}
