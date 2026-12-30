import type { PrismaClient, TrustComponent } from "@prisma/client";
import TRUST_COMPONENTS from "../../../packages/db/src/trust-components.json";

export const DEFAULT_TRUST_COMPONENTS = TRUST_COMPONENTS;

export function computeTruthIndex(components: TrustComponent[]): number {
  if (components.length === 0) return 0;
  const totalWeight = components.reduce((sum, c) => sum + c.weight, 0);
  if (totalWeight === 0) return 0;
  const weightedPassed = components.reduce(
    (sum, c) => sum + (c.passed ? c.weight : 0),
    0,
  );
  return Math.round((weightedPassed / totalWeight) * 100);
}

export async function syncTruthIndex(
  listingId: number,
  prisma: PrismaClient,
): Promise<number> {
  const components = await prisma.trustComponent.findMany({
    where: { listingId },
  });
  const score = computeTruthIndex(components);
  await prisma.listing.update({
    where: { id: listingId },
    data: { truthIndex: score },
  });
  return score;
}

export async function initializeTrustComponents(
  listingId: number,
  prisma: PrismaClient,
): Promise<void> {
  const existing = await prisma.trustComponent.count({ where: { listingId } });
  if (existing > 0) return;
  await Promise.all(
    DEFAULT_TRUST_COMPONENTS.map((c) =>
      prisma.trustComponent.upsert({
        where: { listingId_componentKey: { listingId, componentKey: c.key } },
        create: {
          listingId,
          componentKey: c.key,
          label: c.label,
          weight: c.weight,
          passed: false,
        },
        update: {},
      }),
    ),
  );
}
