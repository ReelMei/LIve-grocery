import "dotenv/config";
import { pathToFileURL } from "node:url";
import express, { NextFunction, Request, Response } from 'express';
import cors from "cors";
import authRouter from "./routes/authRoutes.js";
import addressRouter from "./routes/addressRoutes.js";
import categoryRouter from "./routes/categoryRoutes.js";
import productRouter from "./routes/productRoutes.js";
import uploadRouter, { UPLOADS_DIR } from "./routes/uploadRoutes.js";
import orderRouter from "./routes/orderRoutes.js";
import courierRouter from "./routes/courierRoutes.js";
import courierDeliveryRouter from "./routes/courierDeliveryRoutes.js";
import checkoutRouter from "./routes/checkoutRoutes.js";
import paymentWebhookRouter from "./routes/paymentWebhookRoutes.js";
import deliverySettingsRouter from "./routes/deliverySettingsRoutes.js";
import adminDeliverySettingsRouter from "./routes/adminDeliverySettingsRoutes.js";
import adminRouter from "./routes/adminRoutes.js";
import { serve } from "inngest/express";
import { inngest, functions } from "./inngest/index.js"

export const app = express();

// Middleware
app.use(cors())
// Paystack webhook MUST receive raw JSON bytes before express.json() (AD-6)
app.use(
  "/api/payments/paystack/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  paymentWebhookRouter,
);
app.use(express.json());
app.use(
  "/uploads",
  express.static(UPLOADS_DIR, {
    dotfiles: "ignore",
    setHeaders: (res) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  }),
);

const port = process.env.PORT || 7000;

app.get('/', (req: Request, res: Response) => {
    res.send('Server is Ready!');
});
app.use('/api/auth', authRouter)
app.use('/api/addresses', addressRouter)
app.use('/api/categories', categoryRouter)
app.use('/api/products', productRouter)
app.use('/api/upload', uploadRouter)
app.use('/api/orders', orderRouter)
app.use('/api/checkout', checkoutRouter)
app.use('/api/delivery-settings', deliverySettingsRouter)
app.use('/api/admin/delivery-settings', adminDeliverySettingsRouter)
app.use('/api/admin/couriers', courierRouter)
app.use('/api/admin', adminRouter)
app.use('/api/courier', courierDeliveryRouter)
app.use("/api/inngest", serve({ client: inngest, functions }));

// Error Handle
app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    if (error.type === "entity.parse.failed") {
        return res.status(400).json({
            message: "Invalid request body",
            fieldErrors: { form: ["Send a valid JSON object."] },
        })
    }
    if (error.status === 413 || error.status === 415) {
        const message = error.status === 413 ? "Request body is too large" : "Unsupported request encoding"
        return res.status(error.status).json({ message, fieldErrors: { form: [message] } })
    }
    console.error(error)
    res.status(500).json({message: error.message})
})

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    app.listen(port, () => {
        console.log(`Server is running at http://localhost:${port}`);
    });
}
