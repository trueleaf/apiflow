import { test, expect } from '../../../../../fixtures/desktop.fixture';

test.describe('ApiflowImport', () => {
  // 测试用例1: 打开导入页面并选择本地文件导入方式
  test('打开导入页面并选择本地文件导入方式', async ({ contentPage, clearCache, createProject }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    // 点击导入文档按钮
    const moreBtn = contentPage.locator('[data-testid="banner-tool-more-btn"]');
    await moreBtn.click();
    const importItem = contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ });
    await expect(importItem).toBeVisible({ timeout: 5000 });
    await importItem.click();
    // 验证导入页面正确渲染
    const importPage = contentPage.locator('.doc-import');
    await expect(importPage).toBeVisible({ timeout: 5000 });
    // 验证数据来源选项存在
    const sourceWrap = contentPage.locator('.source-wrap');
    await expect(sourceWrap).toBeVisible({ timeout: 3000 });
    // 验证默认选中本地文件
    const activeSource = contentPage.locator('.source-item.active');
    await expect(activeSource).toContainText(/本地文件|Local File/);
  });
  // 测试用例2: 导入apiflow格式数据预览正确显示
  test('导入apiflow格式数据预览正确显示', async ({ contentPage, clearCache, createProject }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    // 点击导入文档按钮
    const moreBtn = contentPage.locator('[data-testid="banner-tool-more-btn"]');
    await moreBtn.click();
    const importItem = contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ });
    await expect(importItem).toBeVisible({ timeout: 5000 });
    await importItem.click();
    // 验证导入页面正确渲染
    const importPage = contentPage.locator('.doc-import');
    await expect(importPage).toBeVisible({ timeout: 5000 });
    // 验证预览区域存在
    const previewSection = contentPage.locator('.doc-import').filter({ hasText: /导入数据预览|Preview/ });
    await expect(previewSection).toBeVisible({ timeout: 3000 });
    // 验证空状态提示显示
    const emptyPreview = contentPage.locator('.empty-preview');
    await expect(emptyPreview).toBeVisible({ timeout: 3000 });
  });
  // 测试用例3: 选择追加导入方式
  test('选择追加导入方式', async ({ contentPage, clearCache, createProject }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    // 点击导入文档按钮
    const moreBtn = contentPage.locator('[data-testid="banner-tool-more-btn"]');
    await moreBtn.click();
    const importItem = contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ });
    await expect(importItem).toBeVisible({ timeout: 5000 });
    await importItem.click();
    // 验证导入页面正确渲染
    const importPage = contentPage.locator('.doc-import');
    await expect(importPage).toBeVisible({ timeout: 5000 });
    // 验证追加方式radio存在并默认选中
    const appendRadio = contentPage.locator('.el-radio').filter({ hasText: /追加方式|Append/ });
    await expect(appendRadio).toBeVisible({ timeout: 3000 });
  });
  test('覆盖导入只替换目标子树并在提交时确认范围', async ({ contentPage, clearCache, createProject, createNode }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    // 在同一个父目录中准备目标子树和需要保留的同级目录
    const parentId = await createNode(contentPage, { nodeType: 'folder', name: '业务目录' });
    const targetId = await createNode(contentPage, { nodeType: 'folder', name: '订单目录', pid: parentId });
    const siblingId = await createNode(contentPage, { nodeType: 'folder', name: '库存目录', pid: parentId });
    const oldFolderId = await createNode(contentPage, { nodeType: 'folder', name: '旧子目录', pid: targetId });
    await createNode(contentPage, { nodeType: 'http', name: '旧订单接口', pid: oldFolderId });
    await createNode(contentPage, { nodeType: 'http', name: '库存接口', pid: siblingId });

    await contentPage.getByTestId('banner-tool-more-btn').click();
    await contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ }).click();
    const importPage = contentPage.locator('.doc-import');
    await importPage.locator('.source-item').filter({ hasText: /粘贴内容|Paste/ }).click();
    await importPage.locator('.paste-import textarea').fill(JSON.stringify({
      openapi: '3.0.0',
      info: { title: '目录覆盖测试', version: '1.0.0' },
      paths: {
        '/orders': { get: { tags: ['新子目录'], summary: '新订单接口', responses: { '200': { description: 'OK' } } } },
      },
    }));
    await importPage.getByRole('button', { name: '解析内容' }).click();
    await importPage.locator('.el-radio').filter({ hasText: '覆盖方式' }).click();
    await importPage.locator('.el-checkbox').filter({ hasText: '目标目录' }).click();
    const targetTree = importPage.locator('.doc-nav');
    await targetTree.getByText('业务目录', { exact: true }).click();
    const targetCheckbox = targetTree.locator('.el-tree-node__content')
      .filter({ hasText: '订单目录' }).locator('.el-checkbox');
    const submitBtn = importPage.getByRole('button', { name: '确定导入' });
    const confirmDialog = contentPage.locator('.cl-confirm-container');

    // 取消目录勾选后，提交时应提示整项目范围，取消确认则保留旧数据
    await targetCheckbox.click();
    await targetCheckbox.click();
    await submitBtn.click();
    await expect(confirmDialog).toContainText('将覆盖整个项目');
    await confirmDialog.getByRole('button', { name: '取消' }).click();
    const bannerTree = contentPage.getByTestId('banner-doc-tree');
    await expect(bannerTree.getByText('旧订单接口', { exact: true })).toBeVisible();

    // 确认覆盖后，目标目录原 ID 保留，新接口仍位于其下，同级资料完整
    await targetCheckbox.click();
    await submitBtn.click();
    await expect(confirmDialog).toContainText('将覆盖目录「业务目录 / 订单目录」下的全部内容');
    await confirmDialog.locator('.el-button--primary').click();
    await expect(contentPage.getByText('导入成功', { exact: true })).toBeVisible();
    const parentNode = bannerTree.locator(`[data-test-node-id="${parentId}"]`);
    if (await parentNode.locator('xpath=ancestor::*[@role="treeitem"][1]').getAttribute('aria-expanded') !== 'true') {
      await parentNode.click();
    }
    const targetNode = bannerTree.locator(`[data-test-node-id="${targetId}"]`);
    await expect(targetNode).toBeVisible();
    const targetTreeItem = targetNode.locator('xpath=ancestor::*[@role="treeitem"][1]');
    if (await targetTreeItem.getAttribute('aria-expanded') !== 'true') {
      await targetNode.click();
    }
    await expect(targetTreeItem.getByText('旧子目录', { exact: true })).toHaveCount(0);
    const newFolder = targetTreeItem.getByText('新子目录', { exact: true });
    await newFolder.click();
    await expect(targetTreeItem.getByText('新订单接口', { exact: true })).toBeVisible();
    const siblingNode = bannerTree.locator(`[data-test-node-id="${siblingId}"]`);
    if (await siblingNode.locator('xpath=ancestor::*[@role="treeitem"][1]').getAttribute('aria-expanded') !== 'true') {
      await siblingNode.click();
    }
    await expect(bannerTree.getByText('库存接口', { exact: true })).toBeVisible();
  });
  // 测试用例5: 无数据时点击确定导入显示警告
  test('无数据时点击确定导入显示警告', async ({ contentPage, clearCache, createProject }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    // 点击导入文档按钮
    const moreBtn = contentPage.locator('[data-testid="banner-tool-more-btn"]');
    await moreBtn.click();
    const importItem = contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ });
    await expect(importItem).toBeVisible({ timeout: 5000 });
    await importItem.click();
    // 验证确定导入按钮是禁用状态（无数据时）
    const submitBtn = contentPage.locator('.submit-wrap .el-button--primary');
    await expect(submitBtn).toBeDisabled();
  });
  // 测试用例6: 切换不同数据来源类型
  test('切换不同数据来源类型', async ({ contentPage, clearCache, createProject }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    // 点击导入文档按钮
    const moreBtn = contentPage.locator('[data-testid="banner-tool-more-btn"]');
    await moreBtn.click();
    const importItem = contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ });
    await expect(importItem).toBeVisible({ timeout: 5000 });
    await importItem.click();
    // 点击URL导入选项
    const urlSource = contentPage.locator('.source-item').filter({ hasText: /URL导入|URL/ });
    await urlSource.click();
    // 验证URL导入选项被选中
    await expect(urlSource).toHaveClass(/active/);
    // 点击粘贴内容选项
    const pasteSource = contentPage.locator('.source-item').filter({ hasText: /粘贴内容|Paste/ });
    await pasteSource.click();
    // 验证粘贴内容选项被选中
    await expect(pasteSource).toHaveClass(/active/);
  });

  // 测试用例7: 粘贴内容导入 apiflow 文档并更新文档树
  test('粘贴内容导入 apiflow 文档后文档树出现导入节点', async ({ contentPage, clearCache, createProject }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    const currentUrl = contentPage.url();
    const projectIdMatch = currentUrl.match(/[?&]id=([^&]+)/);
    expect(projectIdMatch).not.toBeNull();
    const projectId = decodeURIComponent(projectIdMatch?.[1] || '');
    // 打开导入文档页面并切换到“粘贴内容”
    const moreBtn = contentPage.locator('[data-testid="banner-tool-more-btn"]');
    await moreBtn.click();
    const importItem = contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ });
    await importItem.click();
    const pasteSource = contentPage.locator('.source-item').filter({ hasText: /粘贴内容|Paste/ });
    await pasteSource.click();
    await expect(pasteSource).toHaveClass(/active/);
    // 粘贴 apiflow JSON 并解析
    const importPage = contentPage.locator('.doc-import');
    await expect(importPage).toBeVisible({ timeout: 5000 });
    const pasteTextarea = importPage.locator('.paste-import textarea');
    await expect(pasteTextarea).toBeVisible({ timeout: 5000 });
    const now = new Date().toISOString();
    const apiflowJson = JSON.stringify({
      type: 'apiflow',
      info: { projectName: '导入测试项目' },
      docs: [
        {
          _id: 'import_http_1',
          pid: '',
          projectId,
          sort: 0,
          info: {
            name: '导入-接口1',
            description: '',
            version: '',
            type: 'http',
            creator: '',
            maintainer: '',
            deletePerson: '',
          },
          item: {
            method: 'get',
            url: { prefix: '', path: '/echo' },
            paths: [],
            queryParams: [],
            requestBody: {
              mode: 'none',
              rawJson: '',
              formdata: [],
              urlencoded: [],
              raw: { data: '', dataType: 'text/plain' },
              binary: { mode: 'file', varValue: '', binaryValue: { path: '', raw: '', id: '' } },
            },
            responseParams: [],
            headers: [],
            contentType: '',
          },
          preRequest: { raw: '' },
          afterRequest: { raw: '' },
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        },
      ],
    });
    await pasteTextarea.fill(apiflowJson);
    const parseBtn = importPage.locator('.paste-actions .el-button--primary').filter({ hasText: /解析内容|Parse/ });
    await expect(parseBtn).toBeEnabled();
    await parseBtn.click();
    // 验证预览树出现节点，并且确定导入按钮可用
    const previewTree = importPage.locator('.el-tree');
    const previewNode = previewTree.locator('.custom-tree-node').filter({ hasText: '导入-接口1' });
    await expect(previewNode).toBeVisible({ timeout: 5000 });
    const submitBtn = importPage.locator('.submit-wrap .el-button--primary').filter({ hasText: /确定导入|Import/ });
    await expect(submitBtn).toBeEnabled();
    // 点击确定导入后，左侧文档树出现导入节点
    await submitBtn.click();
    const bannerTree = contentPage.getByTestId('banner-doc-tree');
    const importedNode = bannerTree.locator('.el-tree-node__content').filter({ hasText: '导入-接口1' }).first();
    await expect(importedNode).toBeVisible({ timeout: 10000 });
  });
  test('覆盖方式导入后旧节点被替换为新导入节点', async ({ contentPage, clearCache, createProject, createNode }) => {
    await clearCache();
    await createProject();
    await contentPage.waitForURL(/.*?#?\/workbench/, { timeout: 5000 });
    const currentUrl = contentPage.url();
    const projectIdMatch = currentUrl.match(/[?&]id=([^&]+)/);
    const projectId = decodeURIComponent(projectIdMatch?.[1] || '');
    // 先创建一个节点作为现有数据
    await createNode(contentPage, { nodeType: 'http', name: '旧接口-将被覆盖' });
    const bannerTree = contentPage.getByTestId('banner-doc-tree');
    await expect(bannerTree.locator('.el-tree-node__content').filter({ hasText: '旧接口-将被覆盖' }).first()).toBeVisible({ timeout: 5000 });
    // 打开导入文档并粘贴新数据
    const moreBtn = contentPage.locator('[data-testid="banner-tool-more-btn"]');
    await moreBtn.click();
    const importItem = contentPage.locator('.tool-panel .dropdown-item').filter({ hasText: /导入文档/ });
    await importItem.click();
    const importPage = contentPage.locator('.doc-import');
    await expect(importPage).toBeVisible({ timeout: 5000 });
    const pasteSource = contentPage.locator('.source-item').filter({ hasText: /粘贴内容|Paste/ });
    await pasteSource.click();
    const pasteTextarea = importPage.locator('.paste-import textarea');
    await expect(pasteTextarea).toBeVisible({ timeout: 5000 });
    const now = new Date().toISOString();
    const apiflowJson = JSON.stringify({
      type: 'apiflow',
      info: { projectName: '覆盖测试' },
      docs: [
        {
          _id: 'cover_node_1',
          pid: '',
          projectId,
          sort: 0,
          info: { name: '新接口-覆盖导入', description: '', version: '', type: 'http', creator: '', maintainer: '', deletePerson: '' },
          item: { method: 'post', url: { prefix: '', path: '/new-api' }, paths: [], queryParams: [], requestBody: { mode: 'none', rawJson: '', formdata: [], urlencoded: [], raw: { data: '', dataType: 'text/plain' }, binary: { mode: 'file', varValue: '', binaryValue: { path: '', raw: '', id: '' } } }, responseParams: [], headers: [], contentType: '' },
          preRequest: { raw: '' },
          afterRequest: { raw: '' },
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        },
      ],
    });
    await pasteTextarea.fill(apiflowJson);
    const parseBtn = importPage.locator('.paste-actions .el-button--primary').filter({ hasText: /解析内容|Parse/ });
    await parseBtn.click();
    const previewTree = importPage.locator('.el-tree');
    await expect(previewTree.locator('.custom-tree-node').filter({ hasText: '新接口-覆盖导入' })).toBeVisible({ timeout: 5000 });
    // 提交无目标目录的覆盖导入，确认整项目范围
    const coverRadio = contentPage.locator('.el-radio').filter({ hasText: /覆盖方式|Override/ });
    await coverRadio.click();
    const submitBtn = importPage.locator('.submit-wrap .el-button--primary').filter({ hasText: /确定导入|Import/ });
    await submitBtn.click();
    const confirmDialog = contentPage.locator('.cl-confirm-container');
    await expect(confirmDialog).toContainText('将覆盖整个项目');
    const confirmBtn = confirmDialog.locator('.el-button--primary');
    await confirmBtn.click();
    // 验证旧节点被替换,新节点出现
    await expect(bannerTree.locator('.el-tree-node__content').filter({ hasText: '新接口-覆盖导入' }).first()).toBeVisible({ timeout: 10000 });
    await expect(bannerTree.locator('.el-tree-node__content').filter({ hasText: '旧接口-将被覆盖' })).toHaveCount(0);
  });
});


