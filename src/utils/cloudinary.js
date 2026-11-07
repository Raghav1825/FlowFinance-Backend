import { v2 as cloudinary } from 'cloudinary';
import fs from "fs";

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

// Helper to safely remove local files without throwing exceptions
const removeLocalFile = (localFilePath) => {
    try {
        if (localFilePath && fs.existsSync(localFilePath)) {
            fs.unlinkSync(localFilePath);
        }
    } catch (err) {
        console.error("Error removing local file:", err);
    }
};

// Helper to extract Cloudinary public ID from a full Cloudinary URL
const extractPublicId = (fileUrlOrPublicId) => {
    if (!fileUrlOrPublicId) return null;
    if (!fileUrlOrPublicId.startsWith("http://") && !fileUrlOrPublicId.startsWith("https://")) {
        return fileUrlOrPublicId;
    }
    try {
        const parts = fileUrlOrPublicId.split("/upload/");
        if (parts.length < 2) return null;
        // Remove version prefix if present (e.g. v123456789/)
        const withoutVersion = parts[1].replace(/^v\d+\//, "");
        // Strip extension
        const dotIndex = withoutVersion.lastIndexOf(".");
        return dotIndex !== -1 ? withoutVersion.substring(0, dotIndex) : withoutVersion;
    } catch (error) {
        return null;
    }
};

const uploadOnCloudinary = async (localFilePath) => {
    try {
        if (!localFilePath) return null;
        const response = await cloudinary.uploader.upload(localFilePath, {
            resource_type: "auto"
        });
        removeLocalFile(localFilePath);
        return response;
    } catch (error) {
        removeLocalFile(localFilePath);
        console.error("Cloudinary upload failed:", error);
        return null;
    }
};

const deleteOnCloudinary = async (fileUrlOrPublicId) => {
    try {
        if (!fileUrlOrPublicId) return null;
        const publicId = extractPublicId(fileUrlOrPublicId);
        if (!publicId) return null;
        const response = await cloudinary.uploader.destroy(publicId);
        return response;
    } catch (error) {
        console.error("Cloudinary deletion failed:", error);
        return null;
    }
};

export { uploadOnCloudinary, deleteOnCloudinary, removeLocalFile };
