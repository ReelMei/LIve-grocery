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
const ALLOWED_MIME_EXTENSIONS = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
]);

class InvalidImageTypeError extends Error {
  constructor() {
    super("Only PNG, JPEG, and WebP image files are allowed.");
    this.name = "InvalidImageTypeError";
  }
}

function matchesImageMagicBytes(buffer: Buffer, mimetype: string): boolean {
  if (mimetype === "image/png") {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimetype === "image/jpeg") {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimetype === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

const uploadRouter = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_EXTENSIONS.has(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new InvalidImageTypeError());
  },
});

function handleSingleImageUpload(req: Request, res: Response, next: NextFunction) {
  upload.single("image")(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof InvalidImageTypeError) {
      res.status(400).json({
        message: error.message,
        fieldErrors: { image: [error.message] },
      });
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
        message: "Upload a single image in the 'image' field.",
        fieldErrors: { image: ["Upload a single image in the 'image' field."] },
      });
      return;
    }
    res.status(400).json({ message: "Invalid image upload." });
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

    if (req.file.buffer.length === 0) {
      res.status(400).json({
        message: "Image file cannot be empty.",
        fieldErrors: { image: ["Image file cannot be empty."] },
      });
      return;
    }

    const ext = ALLOWED_MIME_EXTENSIONS.get(req.file.mimetype);
    if (!ext) {
      res.status(400).json({
        message: "Only PNG, JPEG, and WebP image files are allowed.",
        fieldErrors: { image: ["Only PNG, JPEG, and WebP image files are allowed."] },
      });
      return;
    }

    if (!matchesImageMagicBytes(req.file.buffer, req.file.mimetype)) {
      res.status(400).json({
        message: "File content does not match an accepted PNG, JPEG, or WebP image.",
        fieldErrors: { image: ["File content does not match an accepted PNG, JPEG, or WebP image."] },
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
    console.error("Image upload failed:", error);
    res.status(500).json({ message: "Image upload failed." });
  }
});

export default uploadRouter;
