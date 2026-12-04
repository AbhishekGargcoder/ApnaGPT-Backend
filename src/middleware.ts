import type { NextFunction, Request, Response } from "express";
import { createClient } from '@supabase/supabase-js'
import { prisma } from "./db.js";

const supabase_url = process.env.SUPABASE_URL || "https://qksywhrcnlhehuwnwyox.supabase.co";
const supabase_key = process.env.SUPABASE_SECRET_KEY || "sb_secret_hfSKih70Du-lJv2JWoPqQw_02zfznLQ";
const supabaseClient = createClient(supabase_url, supabase_key);

// declare global { // Extending Express's Request interface to include userId.
//     namespace Express {
//         interface Request {
//             userId?: string;
//         }
//     }
// }
export default async function middleware(req: any, res: Response, next: NextFunction) {
    console.log("Middleware called");
    console.log("token: ", req.headers.authorization?.split(" "));
    const token = req.headers.authorization?.split(" ")[1];
    const { data, error } = await supabaseClient.auth.getUser(token);
    
    console.log("User data: ", data);
    
    console.log("Error: ", error);

    const userId = data?.user?.id;
    if (error || !data?.user?.id) {
        res.status(403).json({ message: "Unauthorized user" })
        return;
    }
    try {
        const user = await prisma.user.upsert({
            where: {
                id: data?.user?.id,
            },
            update: {
                email: data?.user!.email!,
                name: data?.user!.user_metadata?.full_name ?? "Unknown User",
            },
            create: {
                id: data?.user!.id,
                email: data?.user!.email!,
                name: data?.user!.user_metadata?.full_name ?? "Unknown User",
                provider:
                    data?.user!.app_metadata.provider === "google"
                        ? "Google"
                        : "Github",
            },
        });
        console.log("response: ", user);
    } catch (error) {
        console.log("error: ", error);
    }
    req.userId = userId; // Attach authenticated user to request
    console.log("User authentication successfull!");
    next();
}