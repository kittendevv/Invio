import { redirect } from "@sveltejs/kit";
import { backendGet } from "$lib/backend";

export const load = async ({ locals }) => {
  if (!locals.user) {
    throw redirect(303, "/login");
  }

  const hasPerm =
    locals.user.isAdmin ||
    locals.user.permissions?.some(
      (p: any) => p.resource === "products" && p.action === "read",
    );

  if (!hasPerm) {
    throw redirect(303, "/dashboard");
  }

  try {
    const [products, settings, taxDefinitions] = await Promise.all([
      backendGet("/api/v1/products", locals.authHeader),
      // Net prices need both. A user without access to them only sees the price.
      backendGet("/api/v1/settings", locals.authHeader).catch(() => null),
      backendGet("/api/v1/tax-definitions", locals.authHeader).catch(
        () => null,
      ),
    ]);
    return {
      products: products || [],
      settings,
      taxDefinitions,
    };
  } catch (err: any) {
    console.error("Failed to load products:", err);
    return {
      error: err.message,
      products: [],
    };
  }
};
