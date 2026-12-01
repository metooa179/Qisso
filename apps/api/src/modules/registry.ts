import type { FastifyPluginAsync } from 'fastify';
import { authRoutes } from './auth/controller.js';
import { storyRoutes } from './stories/controller.js';
import { categoryRoutes } from './stories/categoryController.js';
import { profileRoutes } from './profiles/controller.js';
import { chapterRoutes } from './chapters/controller.js';
import { writerStudioRoutes } from './writer-studio/controller.js';
import { readingListRoutes } from './library/controller.js';
import { searchRoutes } from './search/controller.js';
import { recommendationRoutes } from './recommendations/controller.js';
import { readingRoutes } from './reading/controller.js';
import { readerDashboardRoutes } from './dashboard/controller.js';
import { engagementRoutes } from './social/controller.js';
import { commentRoutes } from './comments/controller.js';
import { coinRoutes } from './coins/controller.js';
import { paymentRoutes } from './payments/controller.js';
import { authorRoutes } from './earnings/controller.js';
import { payoutRoutes } from './payouts/controller.js';
import { moderationRoutes } from './moderation/controller.js';
import { reportRoutes } from './reports/controller.js';
import { supportRoutes } from './meera-ai/controller.js';
import { adminAnalyticsRoutes } from './analytics/adminController.js';
import { adminRoutes } from './admin/controller.js';
import { adminSupportRoutes } from './admin/supportController.js';
import { adminAuditRoutes } from './admin/auditController.js';
import { userAccountRoutes } from './users/controller.js';
import { adminUserRoutes } from './users/adminController.js';
import { walletRoutes } from './wallet/controller.js';
import { walletAdminRoutes } from './wallet/adminController.js';
import { adminFinanceRoutes } from './admin/financeController.js';
import { adminContentRoutes } from './admin/contentController.js';
import { adminJobRoutes } from './admin/jobsController.js';
import { adminPushRoutes } from './admin/pushController.js';
import { adminSecurityRoutes } from './admin/securityController.js';
import { analyticsRoutes } from './analytics/controller.js';
import { adRoutes } from './ads/controller.js';
import { postRoutes } from './social/postController.js';
import { homeRoutes } from './recommendations/homeController.js';
import { chatRoutes } from './chatrooms/controller.js';
import { messagingRoutes } from './messaging/controller.js';
import { callRoutes } from './calling/controller.js';
import { realtimeRoutes } from './messaging/realtimeController.js';
import { notificationRoutes } from './notifications/controller.js';
import { membershipRoutes } from './subscriptions/controller.js';
import { languageRoutes } from './settings/controller.js';
import { platformRoutes } from './settings/platformController.js';
import { storeBillingRoutes } from './payments/storeBillingController.js';
import { uploadRoutes } from './settings/uploadsController.js';

export type ModuleEntry = {
  /** Module and controller, e.g. `stories/category`. */
  name: string;
  plugin: FastifyPluginAsync;
};

/**
 * Every HTTP module the API serves, in registration order. `app.ts` mounts this list
 * and nothing else, so a module that is missing here is missing from the product.
 */
export const modules: readonly ModuleEntry[] = [
  { name: 'auth', plugin: authRoutes },
  { name: 'stories', plugin: storyRoutes },
  { name: 'stories/category', plugin: categoryRoutes },
  { name: 'profiles', plugin: profileRoutes },
  { name: 'chapters', plugin: chapterRoutes },
  { name: 'writer-studio', plugin: writerStudioRoutes },
  { name: 'reading', plugin: readingRoutes },
  { name: 'dashboard', plugin: readerDashboardRoutes },
  { name: 'library', plugin: readingListRoutes },
  { name: 'search', plugin: searchRoutes },
  { name: 'recommendations', plugin: recommendationRoutes },
  { name: 'social', plugin: engagementRoutes },
  { name: 'comments', plugin: commentRoutes },
  { name: 'coins', plugin: coinRoutes },
  { name: 'payments', plugin: paymentRoutes },
  { name: 'earnings', plugin: authorRoutes },
  { name: 'payouts', plugin: payoutRoutes },
  { name: 'moderation', plugin: moderationRoutes },
  { name: 'reports', plugin: reportRoutes },
  { name: 'meera-ai', plugin: supportRoutes },
  { name: 'social/post', plugin: postRoutes },
  { name: 'recommendations/home', plugin: homeRoutes },
  { name: 'chatrooms', plugin: chatRoutes },
  { name: 'messaging', plugin: messagingRoutes },
  { name: 'messaging/realtime', plugin: realtimeRoutes },
  { name: 'calling', plugin: callRoutes },
  { name: 'notifications', plugin: notificationRoutes },
  { name: 'subscriptions', plugin: membershipRoutes },
  { name: 'payments/store-billing', plugin: storeBillingRoutes },
  { name: 'settings', plugin: languageRoutes },
  { name: 'settings/platform', plugin: platformRoutes },
  { name: 'settings/upload', plugin: uploadRoutes },
  { name: 'analytics', plugin: analyticsRoutes },
  { name: 'analytics/admin-analytics', plugin: adminAnalyticsRoutes },
  { name: 'ads', plugin: adRoutes },
  { name: 'admin', plugin: adminRoutes },
  { name: 'admin/admin-support', plugin: adminSupportRoutes },
  { name: 'admin/admin-audit', plugin: adminAuditRoutes },
  { name: 'users', plugin: userAccountRoutes },
  { name: 'users/admin-user', plugin: adminUserRoutes },
  { name: 'wallet', plugin: walletRoutes },
  { name: 'wallet/wallet-admin', plugin: walletAdminRoutes },
  { name: 'admin/admin-finance', plugin: adminFinanceRoutes },
  { name: 'admin/admin-content', plugin: adminContentRoutes },
  { name: 'admin/admin-job', plugin: adminJobRoutes },
  { name: 'admin/admin-push', plugin: adminPushRoutes },
  { name: 'admin/admin-security', plugin: adminSecurityRoutes },
];
