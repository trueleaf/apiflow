import type { ApidocType, ApiNode } from "@src/types";
import { nanoid } from "nanoid";
import type { IDBPDatabase } from 'idb';
import { config } from '@src/config/config';
import { logger } from '@/helper/logger';
import { convertNodesToBannerNodes } from '@/helper';
import { projectCache } from '@/cache/project/projectCache';
import { getWorkspaceDataDB } from '@/cache/workspaceDataCache';
import { onWorkspaceDataChange } from '@/cache/workspaceDataEvents';
export class ApiNodesCache {
  private bannerCache = new Map<
    string,
    { data: ApiNode[]; timestamp: number }
  >();
  private readonly CACHE_TTL = 5 * 60 * 1000;
  private apiNodesDB: IDBPDatabase | null = null;
  private initPromise: Promise<void> | null = null;
  private storeName = config.cacheConfig.apiNodesCache.storeName;
  constructor() {
    onWorkspaceDataChange(stores => {
      if (stores.includes('httpNodeList')) this.bannerCache.clear();
    });
  }
  private async initDB() {
    if (this.apiNodesDB) {
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = (async () => {
      try {
        this.apiNodesDB = await this.openApiNodesDB();
      } catch (error) {
        logger.error('初始化节点缓存数据库失败', { error });
        this.apiNodesDB = null;
      } finally {
        this.initPromise = null;
      }
    })();
    return this.initPromise;
  }
  async getDB() {
    if (!this.apiNodesDB) {
      await this.initDB();

    }
    if (!this.apiNodesDB) {
      throw new Error('接口文档数据库初始化失败');
    }
    return this.apiNodesDB;
  }
  private async openApiNodesDB(): Promise<IDBPDatabase> {
    if (this.apiNodesDB) {
      return this.apiNodesDB;
    }
    const database = await getWorkspaceDataDB() as unknown as IDBPDatabase;
    database.addEventListener('versionchange', () => { this.apiNodesDB = null; this.bannerCache.clear(); });
    this.apiNodesDB = database;
    return database;
  }
  // 使项目节点缓存失效
  invalidateProject(projectId: string): void {
    this.bannerCache.delete(projectId);
  }
  // 获取所有节点
  async getAllNodes(includeDeleted = false): Promise<ApiNode[]> {
    try {
      const db = await this.getDB();
      const allDocs = await db.getAll(this.storeName);
      return allDocs.filter((doc) => doc && (includeDeleted || !doc.isDeleted));
    } catch (error) {
      logger.error('获取节点列表失败', { error });
      return [];
    }
  }
  // 获取项目下面所有节点
  async getNodesByProjectId(projectId: string): Promise<ApiNode[]> {
    const cached = this.bannerCache.get(projectId);
    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
      return cached.data;
    }
    try {
      const db = await this.getDB();
      const docs: ApiNode[] = await db.getAllFromIndex(this.storeName, config.cacheConfig.apiNodesCache.projectIdIndex, projectId);
      const filteredDocs = docs.filter((doc) => !doc.isDeleted);
      this.bannerCache.set(projectId, {
        data: filteredDocs,
        timestamp: Date.now(),
      });
      return filteredDocs;
    } catch (error) {
      logger.error('按索引获取节点列表失败', { error });
      return [];
    }
  }
  // 根据节点id获取节点信息
  async getNodeById(nodeId: string, includeDeleted = false): Promise<ApiNode | null> {
    try {
      const db = await this.getDB();
      const doc = await db.get(this.storeName, nodeId);
      if (doc && (includeDeleted || !doc.isDeleted)) {
        return doc;
      }
      return null;
    } catch (error) {
      logger.error('根据ID获取节点失败', { error });
      return null;
    }
  }
  // 添加一个节点
  async addNode(node: ApiNode): Promise<boolean> {
    try {
      const db = await this.getDB();
      await db.put(this.storeName, node, node._id);
      await this.updateProjectNodeNum(node.projectId);
      this.bannerCache.delete(node.projectId);
      return true;
    } catch (error) {
      logger.error('新增节点失败', { error });
      return false;
    }
  }
  // 新增或修改一个节点
  async replaceNode(node: ApiNode): Promise<boolean> {
    try {
      const db = await this.getDB();
      const existingDoc = await db.get(this.storeName, node._id);
      if (!existingDoc) return false;
      await db.put(this.storeName, node, node._id);
      this.bannerCache.delete(node.projectId);
      return true;
    } catch (error) {
      logger.error('更新节点失败', { error });
      return false;
    }
  }
  // 更新节点名称
  async updateNodeName(nodeId: string, name: string): Promise<boolean> {
    try {
      const db = await this.getDB();
      const existingDoc = await db.get(this.storeName, nodeId);
      if (!existingDoc) return false;
      existingDoc.info.name = name;
      await db.put(this.storeName, existingDoc, nodeId);
      this.bannerCache.delete(existingDoc.projectId);
      return true;
    } catch (error) {
      logger.error('更新节点名称失败', { error });
      return false;
    }
  }
  // 根据节点ID更新节点的部分字段
  async updateNodeById(nodeId: string, updates: Partial<ApiNode>): Promise<boolean> {
    try {
      const db = await this.getDB();
      const existingDoc = await db.get(this.storeName, nodeId);
      if (!existingDoc) return false;
      const updatedDoc = {
        ...existingDoc,
        ...updates,
        _id: nodeId,
        updatedAt: new Date().toISOString(),
      };
      await db.put(this.storeName, updatedDoc, nodeId);
      this.bannerCache.delete(existingDoc.projectId);
      return true;
    } catch (error) {
      logger.error('按ID更新节点失败', { error });
      return false;
    }
  }
  // 删除一个节点
  async deleteNode(nodeId: string): Promise<boolean> {
    try {
      const db = await this.getDB();
      const existingDoc = await db.get(this.storeName, nodeId);
      if (!existingDoc) return false;
      const updatedDoc = {
        ...existingDoc,
        isDeleted: true,
        updatedAt: new Date().toISOString(),
      };
      await db.put(this.storeName, updatedDoc, nodeId);
      await this.updateProjectNodeNum(existingDoc.projectId);
      this.bannerCache.delete(existingDoc.projectId);
      return true;
    } catch (error) {
      logger.error('删除节点失败', { error });
      return false;
    }
  }
  // 批量删除节点
  async deleteNodes(nodeIds: string[]): Promise<boolean> {
    if (nodeIds.length === 0) return true;
    const db = await this.getDB();
    const tx = db.transaction(this.storeName, "readwrite");
    const store = tx.objectStore(this.storeName);
    try {
      let projectId: string | null = null;
      const updatedTimestamp = new Date().toISOString();
      for (const nodeId of nodeIds) {
        const existingDoc = await store.get(nodeId);
        if (existingDoc) {
          projectId = existingDoc.projectId;
          await store.put({
            ...existingDoc,
            isDeleted: true,
            updatedAt: updatedTimestamp,
          }, nodeId);
        }
      }
      await tx.done;
      if (projectId) {
        await this.updateProjectNodeNum(projectId);
        this.bannerCache.delete(projectId);
      }
      return true;
    } catch (error) {
      logger.error('批量删除节点失败', { error });
      return false;
    }
  }
  // 删除整个项目的节点
  async deleteNodesByProjectId(projectId: string): Promise<boolean> {
    const projectNodes = await this.getNodesByProjectId(projectId);
    if (projectNodes.length === 0) return true;
    return await this.deleteNodes(projectNodes.map((node) => node._id));
  }
  // 获取已删除节点列表
  async getDeletedNodesList(projectId: string) {
    try {
      const db = await this.getDB();
      const allDocs = await db.getAllFromIndex(this.storeName, config.cacheConfig.apiNodesCache.projectIdIndex, projectId);
      return allDocs
        .filter((doc) => doc.isDeleted).sort((a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
    } catch (error) {
      logger.error('获取已删除节点列表失败', { error });
      return [];
    }
  }
  // 恢复已删除的文档
  async restoreNode(nodeId: string): Promise<string[]> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(this.storeName, "readwrite");
      const store = tx.objectStore(this.storeName);

      const existingDoc = await store.get(nodeId);
      if (!existingDoc) return [];

      const updatedTimestamp = new Date().toISOString();
      const restoredIds: string[] = [];
      const restoredSet = new Set<string>();
      const addRestoredId = (id: string) => {
        if (!restoredSet.has(id)) {
          restoredSet.add(id);
          restoredIds.push(id);
        }
      };

      const restoreDocIfNeeded = async (doc: ApiNode) => {
        if (!doc.isDeleted) return;
        await store.put({
          ...doc,
          isDeleted: false,
          updatedAt: updatedTimestamp,
        }, doc._id);
        addRestoredId(doc._id);
      };

      await restoreDocIfNeeded(existingDoc);

      // 恢复父链（确保节点挂载路径存在）
      let currentPid = existingDoc.pid;
      while (currentPid) {
        const parentDoc = await store.get(currentPid);
        if (!parentDoc) break;
        await restoreDocIfNeeded(parentDoc);
        currentPid = parentDoc.pid;
      }

      // 如果恢复的是文件夹，则同时恢复其下所有被删除的子孙节点
      if (existingDoc.info?.type === 'folder') {
        let projectDocs: ApiNode[];
        try {
          const index = store.index(config.cacheConfig.apiNodesCache.projectIdIndex);
          projectDocs = await index.getAll(existingDoc.projectId);
        } catch (error) {
          logger.error('按索引读取节点失败，使用全量数据', { error });
          const allDocs = await store.getAll();
          projectDocs = allDocs.filter((doc) => doc.projectId === existingDoc.projectId);
        }

        const childrenByPid = new Map<string, ApiNode[]>();
        for (const doc of projectDocs) {
          const pid = doc.pid || '';
          const arr = childrenByPid.get(pid);
          if (arr) {
            arr.push(doc);
          } else {
            childrenByPid.set(pid, [doc]);
          }
        }

        const stack: string[] = [existingDoc._id];
        const visited = new Set<string>();
        while (stack.length > 0) {
          const currentId = stack.pop();
          if (!currentId) continue;
          if (visited.has(currentId)) continue;
          visited.add(currentId);

          const children = childrenByPid.get(currentId) || [];
          for (const child of children) {
            stack.push(child._id);
            await restoreDocIfNeeded(child);
          }
        }
      }

      await tx.done;
      await this.updateProjectNodeNum(existingDoc.projectId);
      this.bannerCache.delete(existingDoc.projectId);
      return restoredIds;
    } catch (error) {
      logger.error('恢复节点失败', { error });
      return [];
    }
  }
  // 按目标目录和导入方式更新项目文档
  async importNodes(nodes: ApiNode[], projectId: string, options: { cover: boolean; targetFolderId: string }): Promise<boolean> {
    const { cover, targetFolderId } = options;
    const processedDocs = this.prepareDocsWithNewIds(nodes, projectId, targetFolderId);
    const db = await this.getDB();
    const tx = db.transaction(this.storeName, "readwrite");
    const store = tx.objectStore(this.storeName);
    try {
      if (targetFolderId) {
        const folder: ApiNode | undefined = await store.get(targetFolderId);
        if (!folder || folder.projectId !== projectId || folder.info.type !== 'folder' || folder.isDeleted) {
          await tx.done;
          return false;
        }
      }
      let replacedDocs: ApiNode[] = [];
      if (cover) {
        const index = store.index(config.cacheConfig.apiNodesCache.projectIdIndex);
        const existingDocs: ApiNode[] = await index.getAll(projectId);
        if (targetFolderId) {
          const childrenByPid = new Map<string, ApiNode[]>();
          for (const doc of existingDocs) {
            const children = childrenByPid.get(doc.pid) ?? [];
            children.push(doc);
            childrenByPid.set(doc.pid, children);
          }
          const subtreeIds = new Set([targetFolderId]);
          for (const parentId of subtreeIds) {
            for (const child of childrenByPid.get(parentId) ?? []) {
              if (subtreeIds.has(child._id)) continue;
              subtreeIds.add(child._id);
              if (!child.isDeleted) replacedDocs.push(child);
            }
          }
        } else {
          replacedDocs = existingDocs.filter(doc => !doc.isDeleted);
        }
      }
      const updatedAt = new Date().toISOString();
      await Promise.all([
        ...replacedDocs.map(doc => store.put({ ...doc, isDeleted: true, updatedAt }, doc._id)),
        ...processedDocs.map(doc => store.put(doc, doc._id)),
        tx.done,
      ]);
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // 事务已经自动中止
      }
      await tx.done.catch(() => {});
      throw error;
    }
    await this.refreshProjectNodeNum(projectId);
    return true;
  }
  // 更新项目内节点数量(不包含文件夹)
  private async updateProjectNodeNum(projectId: string): Promise<number | null> {
    try {
      const db = await this.getDB();
      const projectDocs = await db.getAllFromIndex(this.storeName, config.cacheConfig.apiNodesCache.projectIdIndex, projectId);
      const docNum = projectDocs.filter(
        (doc) =>
          !doc.isDeleted &&
          doc.info.type !== "folder"
      ).length;
      await projectCache.updateProjectNodeNum(projectId, docNum);
      return docNum;
    } catch (error) {
      logger.error('更新项目文档数量失败', { error });
      return null;
    }
  }
  // 重新计算并同步项目接口数量
  async refreshProjectNodeNum(projectId: string): Promise<number | null> {
    const docNum = await this.updateProjectNodeNum(projectId);
    this.bannerCache.delete(projectId);
    return docNum;
  }
  // 以树形方式获取文件夹
  async getApiNodesAsTree(projectId: string, filterType?: ApidocType) {    
    const projectNodes = await this.getNodesByProjectId(projectId);        
    const folderNodes = projectNodes.filter(node => {
      if (!filterType) {
        return true;
      }
      return node.info.type === 'folder';
    });
    return convertNodesToBannerNodes(folderNodes);
  }
  // getDocTree是getApiNodesAsTree的别名，用于兼容性
  async getDocTree(projectId: string) {
    return this.getApiNodesAsTree(projectId, 'folder');
  }
  // 创建ID映射并更新文档关系
  private prepareDocsWithNewIds(docs: ApiNode[], projectId: string, targetFolderId: string): ApiNode[] {
    const entries = docs.map(doc => ({ doc, id: nanoid() }));
    const idMapping = new Map(entries.filter(({ doc }) => doc._id).map(({ doc, id }) => [doc._id, id]));
    return entries.map(({ doc, id }) => ({
      ...doc,
      _id: id,
      projectId,
      pid: idMapping.get(doc.pid) ?? targetFolderId,
    }));
  }
}
// 导出单例
export const apiNodesCache = new ApiNodesCache();
