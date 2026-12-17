import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { NextFunction, Request, Response } from "express";
import multer from "multer";
import auth from "../middleware/auth.js";
import admin from "../middleware/admin.js";
import cloudinary from "../config/cloudinary.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR = path.resolve(__dirname, "../uploads");

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

const uploadRouter = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype in ALLOWED_MIME_EXTENSIONS) {
      cb(null, true);
      return;
    }
    cb(new multer.MulterError("LIMIT_UNEXPECTED_FILE", file.fieldname));
  },
});

function handleSingleImageUpload(req: Request, res: Response, next: NextFunction) {
  upload.single("image")(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({
          message: "Image must be 5 MB or smaller.",
          fieldErrors: { image: ["Image must be 5 MB or smaller."] },
        });
        return;
      }
      res.status(400).json({
        message: "Only PNG, JPEG, and WebP image files are allowed.",
        fieldErrors: { image: ["Only PNG, JPEG, and WebP image files are allowed."] },
      });
      return;
    }
    const message = error instanceof Error ? error.message : "Invalid image upload.";
    res.status(400).json({ message });
  });
}

function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET,
  );
}

uploadRouter.post("/", auth, admin, handleSingleImageUpload, async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      res.status(400).json({
        message: "No image file provided.",
        fieldErrors: { image: ["Select an image file to upload."] },
      });
      return;
    }

    const ext = ALLOWED_MIME_EXTENSIONS[req.file.mimetype];
    if (!ext) {
      res.status(400).json({
        message: "Only PNG, JPEG, and WebP image files are allowed.",
        fieldErrors: { image: ["Only PNG, JPEG, and WebP image files are allowed."] },
      });
      return;
    }

    if (isCloudinaryConfigured()) {
      const b64 = Buffer.from(req.file.buffer).toString("base64");
      const dataURL = `data:${req.file.mimetype};base64,${b64}`;
      const result = await cloudinary.uploader.upload(dataURL, {
        folder: "grocery-del",
        resource_type: "image",
      });

      res.json({ imageUrl: result.secure_url, url: result.secure_url });
      return;
    }

    await fs.mkdir(UPLOADS_DIR, { recursive: true });
    const filename = `${randomUUID()}.${ext}`;
    await fs.writeFile(path.join(UPLOADS_DIR, filename), req.file.buffer);
    const imageUrl = `/uploads/${filename}`;

    res.json({ imageUrl, url: imageUrl });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Image upload failed.";
    res.status(500).json({ message });
  }
});

export default uploadRouter;
