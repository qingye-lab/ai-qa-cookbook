import { test, expect } from '@playwright/test';
import { LoginPage } from './pages/login.page';
import { InventoryPage } from './pages/inventory.page';

// GitHub Actions 未配置 Secrets 时会注入空字符串，这里用 || 而不是 ?? 才能回退默认值
const USER = process.env.SAUCE_USERNAME || 'standard_user';
const PASS = process.env.SAUCE_PASSWORD || 'secret_sauce';

test.describe('SauceDemo 购物车', () => {
  test('登录后加背包进购物车，角标变成 1', async ({ page }) => {
    const login = new LoginPage(page);
    const inventory = new InventoryPage(page);

    await test.step('登录', async () => {
      await login.goto();
      await login.login(USER, PASS);
    });

    await test.step('确认进入商品页', async () => {
      await expect(page).toHaveURL(/inventory\.html/);
      await expect(inventory.title).toHaveText('Products');
    });

    await test.step('把背包加进购物车并校验角标', async () => {
      await inventory.addToCart('Sauce Labs Backpack');
      await expect(inventory.cartBadge).toHaveText('1');
    });

    await test.step('打开购物车确认商品在列表里', async () => {
      await inventory.openCart();
      await expect(page.getByTestId('title')).toHaveText('Your Cart');
      await expect(page.getByText('Sauce Labs Backpack')).toBeVisible();
    });
  });

  test('加两件商品，角标变成 2', async ({ page }) => {
    const login = new LoginPage(page);
    const inventory = new InventoryPage(page);

    await login.goto();
    await login.login(USER, PASS);
    await expect(page).toHaveURL(/inventory\.html/);

    await inventory.addToCart('Sauce Labs Backpack');
    await inventory.addToCart('Sauce Labs Bike Light');
    await expect(inventory.cartBadge).toHaveText('2');
  });

  test('密码错了，页面报错且进不去商品页', async ({ page }) => {
    const login = new LoginPage(page);

    await login.goto();
    await login.login(USER, 'wrong_password');
    await expect(login.errorBanner).toContainText(
      'Username and password do not match any user in this service',
    );
    await expect(page).not.toHaveURL(/inventory\.html/);
  });

  test('被锁定的账号登录，页面报锁定错误', async ({ page }) => {
    const login = new LoginPage(page);

    await login.goto();
    await login.login('locked_out_user', PASS);
    await expect(login.errorBanner).toContainText('Sorry, this user has been locked out.');
  });
});
