import bcrypt from 'bcryptjs';
import { PrismaClient, TransactionType } from '@prisma/client';

const prisma = new PrismaClient();

const DEMO_USER_ID = 'seed_demo_user';
const DEMO_USER_EMAIL = 'demo@expense-tracker.local';
const DEMO_USER_PASSWORD = 'password123';

/**
 * Mirrors lib/features/expenses/domain/entities/category.dart (AppCategories).
 * icon/color are kept as opaque strings so the Flutter app can map them back
 * to its own IconData/Color constants without the backend knowing about Flutter.
 */
const categories = [
  { id: 'food', label: 'Food', icon: 'restaurant_rounded', color: '#FF9F43', allowedTypes: [TransactionType.expense] },
  { id: 'transport', label: 'Transport', icon: 'directions_car_filled_rounded', color: '#4D96FF', allowedTypes: [TransactionType.expense] },
  { id: 'shopping', label: 'Shopping', icon: 'shopping_bag_rounded', color: '#F368E0', allowedTypes: [TransactionType.expense] },
  { id: 'bills', label: 'Bills', icon: 'receipt_long_rounded', color: '#6C5CE7', allowedTypes: [TransactionType.expense] },
  { id: 'entertainment', label: 'Entertainment', icon: 'movie_rounded', color: '#FF6B6B', allowedTypes: [TransactionType.expense] },
  { id: 'health', label: 'Health', icon: 'favorite_rounded', color: '#0ABDE3', allowedTypes: [TransactionType.expense] },
  { id: 'salary', label: 'Salary', icon: 'account_balance_wallet_rounded', color: '#2D6A4F', allowedTypes: [TransactionType.income] },
  { id: 'freelance', label: 'Freelance', icon: 'laptop_mac_rounded', color: '#38B000', allowedTypes: [TransactionType.income] },
  { id: 'other', label: 'Other', icon: 'category_rounded', color: '#9AA0A6', allowedTypes: [TransactionType.income, TransactionType.expense] },
];

/**
 * Mirrors lib/data/sample_data.dart (buildSampleTransactions) — same seed
 * values, expressed as days-ago offsets resolved to absolute dates at
 * seed time.
 */
const transactionSeeds: [daysAgo: number, categoryId: string, type: TransactionType, amount: number, note: string][] = [
  [88, 'salary', TransactionType.income, 1500.00, 'Monthly salary'],
  [86, 'bills', TransactionType.expense, 650.00, 'Apartment rent'],
  [84, 'food', TransactionType.expense, 42.50, 'Grocery shopping'],
  [82, 'transport', TransactionType.expense, 30.00, 'Fuel top-up'],
  [78, 'freelance', TransactionType.income, 320.00, 'Logo design project'],
  [75, 'entertainment', TransactionType.expense, 15.99, 'Netflix subscription'],
  [65, 'health', TransactionType.expense, 45.00, 'Pharmacy'],
  [60, 'food', TransactionType.expense, 18.75, 'Lunch with friends'],
  [58, 'salary', TransactionType.income, 1500.00, 'Monthly salary'],
  [56, 'bills', TransactionType.expense, 60.00, 'Electricity bill'],
  [53, 'transport', TransactionType.expense, 12.50, 'Metro card top-up'],
  [50, 'food', TransactionType.expense, 65.20, 'Weekly groceries'],
  [47, 'entertainment', TransactionType.expense, 25.00, 'Movie night'],
  [44, 'shopping', TransactionType.expense, 120.00, 'Winter jacket'],
  [40, 'freelance', TransactionType.income, 200.00, 'Website bug fixes'],
  [38, 'other', TransactionType.expense, 20.00, 'Gift for a friend'],
  [35, 'health', TransactionType.expense, 80.00, 'Dentist checkup'],
  [32, 'food', TransactionType.expense, 22.10, 'Coffee & snacks'],
  [29, 'bills', TransactionType.expense, 45.00, 'Internet bill'],
  [28, 'salary', TransactionType.income, 1550.00, 'Monthly salary'],
  [25, 'transport', TransactionType.expense, 40.00, 'Fuel top-up'],
  [21, 'shopping', TransactionType.expense, 55.30, 'Books'],
  [18, 'food', TransactionType.expense, 33.40, 'Groceries'],
  [15, 'entertainment', TransactionType.expense, 40.00, 'Concert ticket'],
  [9, 'health', TransactionType.expense, 25.00, 'Gym supplements'],
  [6, 'food', TransactionType.expense, 27.60, 'Dinner out'],
  [4, 'transport', TransactionType.expense, 18.00, 'Ride share'],
  [2, 'freelance', TransactionType.income, 250.00, 'Consulting session'],
  [1, 'food', TransactionType.expense, 12.50, 'Breakfast'],
  [0, 'shopping', TransactionType.expense, 34.99, 'Phone case'],
];

function daysAgo(days: number): Date {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - days);
  return d;
}

async function main() {
  for (const category of categories) {
    await prisma.category.upsert({
      where: { id: category.id },
      update: category,
      create: category,
    });
  }

  const demoUser = await prisma.user.upsert({
    where: { id: DEMO_USER_ID },
    update: {},
    create: {
      id: DEMO_USER_ID,
      email: DEMO_USER_EMAIL,
      passwordHash: await bcrypt.hash(DEMO_USER_PASSWORD, 10),
      fullName: 'Demo User',
    },
  });

  await prisma.transaction.deleteMany({ where: { id: { startsWith: 'seed_' } } });

  await prisma.transaction.createMany({
    data: transactionSeeds.map(([daysBack, categoryId, type, amount, note], i) => ({
      id: `seed_${String(i + 1).padStart(3, '0')}`,
      amount,
      categoryId,
      type,
      date: daysAgo(daysBack),
      note,
      userId: demoUser.id,
    })),
  });

  console.log(`Seeded ${categories.length} categories, demo user (${demoUser.email} / ${DEMO_USER_PASSWORD}), and ${transactionSeeds.length} transactions.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
