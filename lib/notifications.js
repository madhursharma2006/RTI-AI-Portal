import { pgRepo } from './pg-repo.js';
import { getPrisma } from './prisma.js';
import { logSanitizedDbError } from './pg-errors.js';

/**
 * Check open RTI applications for the user and automatically create deadline notifications
 * if due soon (<= 3 days) or overdue, debounced so notifications aren't duplicated within 24h.
 */
export async function checkAndGenerateDeadlineNotifications(userId) {
  try {
    const prisma = getPrisma();
    const openApplications = await prisma.rtiApplication.findMany({
      where: {
        userId,
        status: 'under_review',
      },
      select: {
        id: true,
        subject: true,
        dueDate: true,
      },
    });

    if (!openApplications.length) return;

    const now = Date.now();
    const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

    for (const app of openApplications) {
      const diffMs = new Date(app.dueDate).getTime() - now;
      const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

      // Trigger if 3 days or fewer left, or already overdue
      if (daysLeft <= 3) {
        // Check if a deadline notification already exists in the last 24h for this application
        const recent = await prisma.notification.findFirst({
          where: {
            userId,
            applicationId: app.id,
            type: 'deadline',
            createdAt: { gte: oneDayAgo },
          },
        });

        if (!recent) {
          const isOverdue = daysLeft < 0;
          const title = isOverdue ? 'Application Overdue' : 'Application Deadline Warning';
          const message = isOverdue
            ? `Your RTI application ${app.id} (${app.subject}) has passed its statutory deadline.`
            : `Your RTI application ${app.id} (${app.subject}) is due in ${daysLeft === 0 ? 'less than 24 hours' : `${daysLeft} day(s)`}.`;

          await prisma.notification.create({
            data: {
              userId,
              applicationId: app.id,
              title,
              message,
              type: 'deadline',
            },
          });
        }
      }
    }
  } catch (err) {
    logSanitizedDbError('notifications-deadline-check', err);
  }
}

export async function getNotifications(userId, options = {}) {
  await checkAndGenerateDeadlineNotifications(userId);
  return pgRepo.listNotificationsForUser(userId, options);
}

export async function getUnreadCount(userId) {
  return pgRepo.getUnreadNotificationCount(userId);
}

export async function markRead(id, userId) {
  return pgRepo.markNotificationAsRead(id, userId);
}

export async function markAllRead(userId) {
  return pgRepo.markAllNotificationsAsRead(userId);
}
