import { cron, Inngest } from "inngest";
import { prisma } from "../config/prisma.js";
import { FulfillmentStatus } from "../generated/prisma/client.js";
import sendEmail from "../config/nodemailer.js";
import { verifyAndConfirmPaystackEvent } from "../services/paymentConfirmationService.js";
import {
  processReservationExpiryCheck,
  reconcileUnconfirmedPayments,
  sweepExpiredReservations,
} from "../services/reservationRecoveryService.js";

const LOW_STOCK_THRESHOLD = 6;

// Create a client to send and receive events
export const inngest = new Inngest({ id: "enzo-cart" });

// Low stock alert to {Admin} when product stock is low:
const lowStockAlert = inngest.createFunction(
  { id: "low-stock-alert", 
    name: "Low Stock Alert",
    triggers: [{ event: "inventory/stock.updated" }] },
  async ({ event, step }) => {
   const { productId} = event.data;
   const product = await step.run('fetch product', async() => {
    // Fetch product details from your database
    return await prisma.product.findUnique({
        where: {id: productId},
    })
   })

   if(!product || product.stock === null || product.stock > LOW_STOCK_THRESHOLD){
    return {skipped: true, stock: product?.stock}
   }

   await step.run("send low stock alert email", async() => {
    // Send email to admin
    const adminEmail = process.env.ADMIN_EMAILS ? process.env.ADMIN_EMAILS.split(",").map((e) => e.trim()) : [];

    if(adminEmail.length === 0){
        return {skipped: true, reason: "No admin email found"}
    };

    await sendEmail({
        to: adminEmail.join(","),
        subject: `Low Stock Alert ${product.name}`,
        body: `<div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: auto; border: 1px solid #e5e7eb; border-radius: 16px; overflow: hidden;">
                        <div style="background: linear-gradient(135deg, #dc2626, #ef4444); padding: 24px 28px;">
                            <h2 style="color: #fff; margin: 0; font-size: 20px;">Low Stock Alert</h2>
                        </div>
                        <div style="padding: 28px;">
                            <div style="display: flex; align-items: center; gap: 16px; margin-bottom: 20px;">
                                ${product.image ? `<img src="${product.image}" alt="${product.name}" style="width: 64px; height: 64px; border-radius: 12px; object-fit: cover;" />` : ""}
                                <div>
                                    <h3 style="margin: 0 0 4px; font-size: 18px; color: #111827;">${product.name}</h3>
                                    <p style="margin: 0; font-size: 14px; color: #6b7280;">${product.category} • ${product.unit}</p>
                                </div>
                            </div>
                            <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 12px; padding: 16px; text-align: center;">
                                <p style="margin: 0 0 4px; font-size: 13px; color: #991b1b; font-weight: 600;">CURRENT STOCK</p>
                                <p style="margin: 0; font-size: 32px; font-weight: 700; color: #dc2626;">${product.stock}</p>
                                <p style="margin: 4px 0 0; font-size: 12px; color: #6b7280;">units remaining</p>
                            </div>
                            <p style="margin: 20px 0 0; font-size: 13px; color: #9ca3af; text-align: center;">Please restock this item as soon as possible.</p>
                        </div>
                    </div>`
    })


   })

   return {alerted: true, product: product.name, stock: product.stock}

  },
);



// MOnthly Offers Email (First of every month) to all users with offers and discounts
const sendMonthlyOffers = inngest.createFunction({
    id : "Send-Monthly-Offers",
    name: "Monthly Payday Offers",
    triggers: [cron("0 10 1 * *")]
}, async ({step}) => {
    const {deals, users} = await step.run("fetch-deals-and-users", async() => {
        // Get top discounted products as featured deals
        const products = await prisma.product.findMany({
            where: {stock: {gt: 0}},
            orderBy: {originalPrice: "desc"},
            take: 6,
        })

        const allUsers = await prisma.user.findMany({
            select: {name: true, email: true}
        })
        return {deals: products, users: allUsers}
    })

    if(users.length === 0 || deals.length === 0){
        return {skipped: true, reason: "No users or deals"}
    }


let sentCount = 0;
 // Send in batches of 10 to avoid overwhelming mail server

 const batchSize = 10;
 for(let i = 0; i<users.length; i += batchSize){
    const batch = users.slice(i, i + batchSize);
    await step.run(`send-oofers-batch-${i}`, async ()=> {
        for (const u of batch) {
            await sendEmail({
                to: u.email,
                subject: `Fresh Pick Everyday Just For You`,
                body: `<div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: auto; border: 1px solid #e5e7eb; border-radius: 16px; overflow: hidden;">
                
                <div style="background: linear-gradient(135deg, #f97316, #fb923c); padding: 24px 28px;">
                    <h2 style="color: #fff; margin: 0; font-size: 20px;">Fresh Picks Just For You!</h2>
                    <p style="color: rgba(255,255,255,0.85); margin: 6px 0 0; font-size: 13px;">
                        Exclusive offers to kick off your month right
                    </p>
                </div>

                <div style="padding: 28px;">
                    <p style="margin: 0 0 20px; font-size: 15px; color: #374151;">
                        Hi <strong>${u.name}</strong>, check out this month's top picks!
                    </p>

                    <table width="100%" cellpadding="0" cellspacing="0">
                        ${deals
                            .reduce((rows: any, _, i: number) => {
                                if (i % 3 === 0) {
                                    rows.push(deals.slice(i, i + 3));
                                }
                                return rows;
                            }, [])
                            .map(
                                (row: any) => `
                                <tr>
                                    ${row
                                        .map(
                                            (p: any) => `
                                            <td style="width: 33%; padding: 8px; vertical-align: top;">
                                                <div style="border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden; text-align: center;">
                                                    ${p.image ? `<img src="${p.image}" alt="${p.name}" style="width: 100%; height: 100px; object-fit: cover;" />` : ""}
                                                    <div style="padding: 10px;">
                                                        <p style="margin: 0; font-size: 13px; font-weight: 600; color: #111827;">
                                                            ${p.name}
                                                        </p>
                                                        <p style="margin: 4px 0 0; font-size: 15px; font-weight: 700; color: #16a34a;">
                                                            $${p.price.toFixed(2)}
                                                            ${p.originalPrice > p.price ? `<span style="font-size: 11px; color: #9ca3af; text-decoration: line-through; margin-left: 4px;">$${p.originalPrice.toFixed(2)}</span>` : ""}
                                                        </p>
                                                    </div>
                                                </div>
                                            </td>`
                                        )
                                        .join("")}
                                </tr>`
                            )
                            .join("")}
                    </table>

                    <div style="text-align: center; margin-top: 24px;">
                        <a href="${process.env.CLIENT_URL || "http://localhost:5173"}/products"
                           style="display: inline-block; background: #16a34a; color: #fff; padding: 12px 32px; border-radius: 12px; text-decoration: none; font-weight: 600; font-size: 14px;">
                           Shop All Deals →
                        </a>
                    </div>
                </div>
            </div>`
            })
        }
    })
     sentCount += batch.length; 
 }
 return {sent: sentCount}

    
})

// Auto-Assign Rider available in 5 mintues
const autoAssignRider = inngest.createFunction({
    id: 'auto-assign-rider',
    name: "Auto Assign Delivery Rider",
    triggers: [{event: "order/placed"}]

}, async ({event, step})=> {
    const {orderId} = event.data;


    // Wait 10 minutes before assigning Rider
    await step.sleep('wait-10-min', "10m");


    const result = await step.run("assign-rider", async() => {
        const order = await prisma.order.findUnique({
            where: {id: orderId}
        })

        // SKip if order is invalid, assingned already or cancelled.

        if(!order) return { skipped: true, reason: "Order not Found"};
        if(!order.deliveryPartnerId) return { skipped: true, reason: "Order already assigned"};
        if(order.fulfillmentStatus === FulfillmentStatus.CANCELLED || order.fulfillmentStatus === FulfillmentStatus.DELIVERED) return { skipped: true, reason: `order is ${order.fulfillmentStatus}`};


        // Find active and Free Rider not assigned ones
        const busyOrders = await prisma.order.findMany({where: {
            fulfillmentStatus: {in: [FulfillmentStatus.ASSIGNED, FulfillmentStatus.PACKED, FulfillmentStatus.OUT_FOR_DELIVERY]},
            deliveryPartnerId: {not: null}
        },
        select: {deliveryPartnerId: true}
    })

     const busyRiderIds = busyOrders.map((o) => o.deliveryPartnerId)


     const availableRider = await prisma.deliveryPartner.findFirst({
        where: {
            isActive: true,
            id: {notIn: busyRiderIds as string[]}
        }
     })

     if(!availableRider) return { skipped: true, reason: "No Riders active this moment; Sorry!"}


     // Generate OTP
     const otp = Math.floor(100000 + Math.random() * 900000).toString();

     const history = (Array.isArray(order.statusHistory) ? order.statusHistory : []) as any [];
     history.push({
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: FulfillmentStatus.ASSIGNED,
        note: `Auto Assigned to ${availableRider.name}`,
        timestamp: new Date().toISOString(),
     })

     await prisma.order.update({
        where: {id: orderId},
        data: {
            deliveryPartnerId: availableRider.id,
            deliveryOtp: otp,
            fulfillmentStatus: FulfillmentStatus.ASSIGNED,
            statusHistory: history,
        }
     })


     return {
        assigned: true,
        riderId: availableRider.id,
        riderName: availableRider.name,
        orderId: orderId,
     }

    })
})



const processPaystackEvent = inngest.createFunction(
  {
    id: "process-paystack-event",
    name: "Process Paystack Payment Event",
    triggers: [{ event: "payment/paystack.received" }],
  },
  async ({ event, step }) => {
    const paymentEventId = String(event.data?.paymentEventId ?? "");
    if (!paymentEventId) {
      return { outcome: "IGNORED", reason: "Missing paymentEventId" };
    }
    return step.run("verify-and-confirm-paystack-event", async () => {
      return verifyAndConfirmPaystackEvent(paymentEventId);
    });
  },
);

const expireStockReservation = inngest.createFunction(
  {
    id: "expire-stock-reservation",
    name: "Expire Stock Reservation",
    triggers: [{ event: "checkout/reservation.created" }],
  },
  async ({ event, step }) => {
    const orderId = String(event.data?.orderId ?? "");
    const paymentAttemptId = String(event.data?.paymentAttemptId ?? "");
    const reservationBatchId =
      typeof event.data?.reservationBatchId === "string" && event.data.reservationBatchId.length > 0
        ? event.data.reservationBatchId
        : undefined;

    if (!orderId || !paymentAttemptId) {
      return { outcome: "SKIPPED", reason: "Missing orderId or paymentAttemptId" };
    }

    await step.sleep("wait-initial-hold", "30m");

    const firstCheck = await step.run("check-at-30m", async () => {
      return processReservationExpiryCheck({
        orderId,
        paymentAttemptId,
        reservationBatchId,
      });
    });

    if (firstCheck.outcome !== "EXTENDED") {
      return firstCheck;
    }

    await step.sleep("wait-extension", "10m");

    return step.run("final-expiry-at-40m", async () => {
      return processReservationExpiryCheck({
        orderId,
        paymentAttemptId,
        reservationBatchId,
      });
    });
  },
);

const sweepExpiredReservationsJob = inngest.createFunction(
  {
    id: "sweep-expired-reservations",
    name: "Sweep Expired Reservations",
    triggers: [cron("*/2 * * * *")],
  },
  async ({ step }) => {
    return step.run("sweep-expired-reservations", async () => {
      return sweepExpiredReservations();
    });
  },
);

const reconcileUnconfirmedPaymentsJob = inngest.createFunction(
  {
    id: "reconcile-unconfirmed-payments",
    name: "Reconcile Unconfirmed Payments",
    triggers: [cron("*/10 * * * *")],
  },
  async ({ step }) => {
    return step.run("reconcile-unconfirmed-payments", async () => {
      return reconcileUnconfirmedPayments();
    });
  },
);

export const functions = [
  lowStockAlert,
  sendMonthlyOffers,
  processPaystackEvent,
  expireStockReservation,
  sweepExpiredReservationsJob,
  reconcileUnconfirmedPaymentsJob,
];
