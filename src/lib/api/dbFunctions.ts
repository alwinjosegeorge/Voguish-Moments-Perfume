import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders, getRequestIP } from "@tanstack/react-start/server";
import { pool } from "../db.server";
import { sendMetaCapiEvent } from "../metaCapi.server";
import { Product, getMergedProducts, PRODUCTS } from "@/data/catalog";
import { z } from "zod";
import path from "path";
import fs from "fs/promises";

function mapDbProduct(row: any): Product {
  return {
    slug: row.slug,
    name: row.name,
    category: row.category,
    price: row.price,
    priceLabel: `₹${row.price.toLocaleString("en-IN")}`,
    img: row.img,
    hr: row.hr || "12 HR",
    description: row.description,
    base: row.base,
    isCustom: row.is_custom,
    pricing: row.pricing || undefined,
    badge: row.badge || undefined,
    featuredOnHomepage: row.featured_on_homepage,
    heroTitle: row.hero_title || undefined,
    heroDescription: row.hero_description || undefined,
    hoverImg: row.hover_img || undefined,
    gallery: row.gallery || [],
  };
}

let stockTableReady = false;
async function ensureProductStockTable() {
  if (stockTableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_stock (
      slug VARCHAR(255) PRIMARY KEY,
      out_of_stock JSONB DEFAULT '[]'::jsonb,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  stockTableReady = true;
}

export const getProductsDb = createServerFn({ method: "GET" })
  .handler(async () => {
    const filePath = path.resolve(process.cwd(), "src/data/custom_products.json");
    let custom: any[] = [];
    try {
      const raw = await fs.readFile(filePath, "utf-8");
      custom = JSON.parse(raw);
    } catch (e) {
      custom = [];
    }

    const mapped = custom.map((c) => ({
      slug: c.slug,
      name: c.name,
      category: c.category,
      price: c.price,
      priceLabel: `₹${c.price.toLocaleString("en-IN")}`,
      img: c.img,
      hr: c.hr || "12 HR",
      description: c.description,
      base: c.base,
      isCustom: true,
      pricing: c.pricing,
      badge: c.badge,
      featuredOnHomepage: c.featuredOnHomepage || false,
      heroTitle: c.heroTitle,
      heroDescription: c.heroDescription,
      hoverImg: c.hoverImg,
      gallery: c.gallery || [],
      outOfStock: c.outOfStock,
    }));

    const customSlugs = mapped.map((p) => p.slug);
    const baseProducts = PRODUCTS.filter((p) => !customSlugs.includes(p.slug));
    const merged = [...baseProducts, ...mapped];

    let stockMap: Record<string, string[]> = {};
    try {
      await ensureProductStockTable();
      const res = await pool.query("SELECT slug, out_of_stock FROM product_stock");
      for (const row of res.rows) {
        const arr = typeof row.out_of_stock === "string"
          ? JSON.parse(row.out_of_stock)
          : row.out_of_stock;
        if (Array.isArray(arr)) {
          stockMap[row.slug] = arr;
        }
      }
    } catch (err) {
      console.error("[Stock] Failed to load product_stock from DB:", err);
    }

    return merged.map((p) =>
      Object.prototype.hasOwnProperty.call(stockMap, p.slug)
        ? { ...p, outOfStock: stockMap[p.slug] }
        : p
    );
  });

export const updateProductStockDb = createServerFn({ method: "POST" })
  .validator(
    z.object({
      slug: z.string(),
      outOfStock: z.array(z.string()),
    })
  )
  .handler(async ({ data }) => {
    await ensureProductStockTable();
    await pool.query(
      `
      INSERT INTO product_stock (slug, out_of_stock, updated_at)
      VALUES ($1, $2, CURRENT_TIMESTAMP)
      ON CONFLICT (slug) DO UPDATE SET
        out_of_stock = EXCLUDED.out_of_stock,
        updated_at = CURRENT_TIMESTAMP
      `,
      [data.slug, JSON.stringify(data.outOfStock)]
    );
    return { success: true, slug: data.slug, outOfStock: data.outOfStock };
  });

export const createOrUpdateProductDb = createServerFn({ method: "POST" })
  .validator(
    z.object({
      slug: z.string(),
      name: z.string(),
      category: z.string(),
      price: z.number(),
      img: z.string(),
      hr: z.string().optional(),
      description: z.string().optional(),
      base: z.string().optional(),
      isCustom: z.boolean().optional(),
      pricing: z.any().optional(),
      badge: z.string().optional(),
      featuredOnHomepage: z.boolean().optional(),
      heroTitle: z.string().optional(),
      heroDescription: z.string().optional(),
      hoverImg: z.string().optional(),
      gallery: z.array(z.string()).optional(),
    })
  )
  .handler(async ({ data }) => {
    const filePath = path.resolve(process.cwd(), "src/data/custom_products.json");
    let list: any[] = [];
    try {
      const raw = await fs.readFile(filePath, "utf-8");
      list = JSON.parse(raw);
    } catch (e) {
      list = [];
    }

    const index = list.findIndex((p) => p.slug === data.slug);
    const mappedProduct = {
      slug: data.slug,
      name: data.name,
      category: data.category,
      price: data.price,
      img: data.img,
      hr: data.hr || "12 HR",
      description: data.description || "",
      base: data.base,
      isCustom: true,
      pricing: data.pricing || undefined,
      badge: data.badge || undefined,
      featuredOnHomepage: data.featuredOnHomepage || false,
      heroTitle: data.heroTitle || undefined,
      heroDescription: data.heroDescription || undefined,
      hoverImg: data.hoverImg || undefined,
      gallery: data.gallery || [],
    };

    if (index >= 0) {
      list[index] = mappedProduct;
    } else {
      list.push(mappedProduct);
    }

    await fs.writeFile(filePath, JSON.stringify(list, null, 2), "utf-8");
    return mappedProduct;
  });

export const deleteProductDb = createServerFn({ method: "POST" })
  .validator(z.object({ slug: z.string() }))
  .handler(async ({ data }) => {
    const filePath = path.resolve(process.cwd(), "src/data/custom_products.json");
    let list: any[] = [];
    try {
      const raw = await fs.readFile(filePath, "utf-8");
      list = JSON.parse(raw);
    } catch (e) {
      list = [];
    }

    const filtered = list.filter((p) => p.slug !== data.slug);
    await fs.writeFile(filePath, JSON.stringify(filtered, null, 2), "utf-8");
    return { success: true };
  });

export const createOrderDb = createServerFn({ method: "POST" })
  .validator(
    z.object({
      id: z.string(),
      customerName: z.string(),
      customerPhone: z.string(),
      deliveryAddress: z.object({
        house: z.string(),
        area: z.string(),
        district: z.string(),
        state: z.string(),
        pin: z.string(),
      }),
      paymentId: z.string().optional().nullable(),
      items: z.array(z.any()),
      subtotal: z.number(),
      shipping: z.number(),
      total: z.number(),
      status: z.string().optional(),
      dateString: z.string().optional().nullable(),
      fbp: z.string().optional().nullable(),
      fbc: z.string().optional().nullable(),
    })
  )
  .handler(async ({ data }) => {
    const input = data;
    const initialStatus = input.status || "WAITING";
    const initialHistory = [{ status: initialStatus, timestamp: new Date().toISOString() }];
    await pool.query(
      `
      INSERT INTO orders (
        id, customer_name, customer_phone, delivery_house, delivery_area, 
        delivery_district, delivery_state, delivery_pin, payment_id, 
        items, subtotal, shipping, total, status, date_string, status_history
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
    `,
      [
        input.id,
        input.customerName,
        input.customerPhone,
        input.deliveryAddress.house,
        input.deliveryAddress.area,
        input.deliveryAddress.district,
        input.deliveryAddress.state,
        input.deliveryAddress.pin,
        input.paymentId || null,
        JSON.stringify(input.items),
        input.subtotal,
        input.shipping,
        input.total,
        initialStatus,
        input.dateString || null,
        JSON.stringify(initialHistory),
      ]
    );

    // Conversions API tracking
    try {
      const headers = getRequestHeaders();
      const userAgent = headers["user-agent"] || undefined;
      const clientIp = getRequestIP({ xForwardedFor: true }) || undefined;

      const nameParts = input.customerName.trim().split(/\s+/);
      const firstName = nameParts[0] || "";
      const lastName = nameParts.slice(1).join(" ") || "";

      sendMetaCapiEvent({
        eventName: "Purchase",
        eventId: input.id,
        eventSourceUrl: "https://voguishmoments.com/cart",
        userData: {
          phone: input.customerPhone,
          firstName,
          lastName,
          clientIpAddress: clientIp,
          clientUserAgent: userAgent,
          fbp: input.fbp || undefined,
          fbc: input.fbc || undefined,
        },
        customData: {
          value: input.total,
          currency: "INR",
          contents: input.items.map((item: any) => ({
            id: item.slug,
            quantity: item.qty,
            price: item.price,
          })),
          content_type: "product",
        },
      }).catch((err) => {
        console.error("[Meta CAPI] Event transmission failed asynchronously:", err);
      });
    } catch (capiError) {
      console.error("[Meta CAPI] Error preparing or sending CAPI event:", capiError);
    }

    return { success: true };
  });

export const getOrdersDb = createServerFn({ method: "GET" })
  .handler(async () => {
    const res = await pool.query("SELECT * FROM orders ORDER BY created_at DESC");
    return res.rows.map((row) => ({
      id: row.id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      deliveryAddress: {
        house: row.delivery_house,
        area: row.delivery_area,
        district: row.delivery_district,
        state: row.delivery_state,
        pin: row.delivery_pin,
      },
      paymentId: row.payment_id || undefined,
      items: row.items,
      subtotal: row.subtotal,
      shipping: row.shipping,
      total: row.total,
      status: row.status,
      date: row.date_string,
      statusHistory: row.status_history || [],
    }));
  });

export const updateOrderStatusDb = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string(), status: z.string() }))
  .handler(async ({ data }) => {
    const input = data;
    
    // Fetch existing status history
    const res = await pool.query("SELECT status_history FROM orders WHERE id = $1", [input.id]);
    let history = [];
    if (res.rows.length > 0 && res.rows[0].status_history) {
      history = typeof res.rows[0].status_history === "string" 
        ? JSON.parse(res.rows[0].status_history) 
        : res.rows[0].status_history;
    }
    if (!Array.isArray(history)) {
      history = [];
    }
    
    // Append the new status update with timestamp
    history.push({ status: input.status, timestamp: new Date().toISOString() });

    await pool.query(
      "UPDATE orders SET status = $1, status_history = $2 WHERE id = $3", 
      [input.status, JSON.stringify(history), input.id]
    );
    return { success: true };
  });

export const deleteOrderDb = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const input = data;
    await pool.query("DELETE FROM orders WHERE id = $1", [input.id]);
    return { success: true };
  });

export const getOrderByIdDb = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const res = await pool.query("SELECT * FROM orders WHERE id = $1", [data.id]);
    if (res.rows.length === 0) {
      return null;
    }
    const row = res.rows[0];
    return {
      id: row.id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      deliveryAddress: {
        house: row.delivery_house,
        area: row.delivery_area,
        district: row.delivery_district,
        state: row.delivery_state,
        pin: row.delivery_pin,
      },
      paymentId: row.payment_id || undefined,
      items: row.items,
      subtotal: row.subtotal,
      shipping: row.shipping,
      total: row.total,
      status: row.status,
      date: row.date_string,
      statusHistory: row.status_history || [],
      createdAt: row.created_at,
    };
  });

export const searchOrdersDb = createServerFn({ method: "POST" })
  .validator(z.object({ query: z.string() }))
  .handler(async ({ data }) => {
    const rawQuery = data.query.trim();
    if (!rawQuery) {
      return { type: "NONE", orders: [] };
    }

    const mapDbOrderRow = (row: any) => ({
      id: row.id,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      deliveryAddress: {
        house: row.delivery_house,
        area: row.delivery_area,
        district: row.delivery_district,
        state: row.delivery_state,
        pin: row.delivery_pin,
      },
      paymentId: row.payment_id || undefined,
      items: row.items,
      subtotal: row.subtotal,
      shipping: row.shipping,
      total: row.total,
      status: row.status,
      date: row.date_string,
      statusHistory: row.status_history || [],
      createdAt: row.created_at,
    });

    // 1. Try exact Order ID search
    const idRes = await pool.query(
      "SELECT * FROM orders WHERE LOWER(id) = LOWER($1)",
      [rawQuery]
    );
    if (idRes.rows.length > 0) {
      return {
        type: "EXACT",
        orders: idRes.rows.map(mapDbOrderRow),
      };
    }

    // 2. Try phone number search (clean non-digits)
    const cleanDigits = rawQuery.replace(/\D/g, "");
    if (cleanDigits.length >= 8) {
      const last10 = cleanDigits.slice(-10);
      const phoneRes = await pool.query(
        "SELECT * FROM orders WHERE REGEXP_REPLACE(customer_phone, '\\\\D', '', 'g') LIKE $1 OR customer_phone LIKE $2 ORDER BY created_at DESC",
        [`%${last10}`, `%${rawQuery}%`]
      );
      if (phoneRes.rows.length > 0) {
        return {
          type: "LIST",
          orders: phoneRes.rows.map(mapDbOrderRow),
        };
      }
    }

    return {
      type: "NONE",
      orders: [],
    };
  });


